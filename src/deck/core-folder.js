/* ---- the Core folder: everything Neon keeps in one place ---- */
/** Where a path goes under the Core folder `root`; `from` = the Core folder's old name ('' when it did not change). */
function corePath(p, from, root) {
  return normalizePath(`${root}/${from && p.startsWith(from + '/') ? p.slice(from.length + 1) : p}`);
}
Object.assign(NeonDeck.prototype, {
  /**
   * Puts everything the Neon plugins keep (tickets, time log, reviews,
   * quick tasks, daily notes, templates, backups, the guide) under one Core
   * folder, so the vault root holds Core plus the user's own folders.
   * Uses fileManager.renameFile, so links are updated. Settings of the
   * satellites are patched in memory, or in their data.json when disabled.
   */
  async tidyIntoCore(manual) {
    if (this._tidying) return;
    this._tidying = true;
    try {
      const app = this.app;
      const root = normalizePath(this.settings.coreFolder || 'Core');
      const get = (p) => app.vault.getAbstractFileByPath(normalizePath(p));
      const inCore = (p) => p === root || p.startsWith(root + '/');
      // the folder was renamed in settings: what sits in the old one keeps its place inside the new one
      const from = this.settings.coreFrom && this.settings.coreFrom !== root ? this.settings.coreFrom : '';
      const targetOf = (p) => corePath(p, from, root);
      const saves = [];
      // a plugin's settings: live if loaded, else its data.json
      const sat = async (id) => {
        const pl = neonPlugin(app, id);
        if (pl && pl.settings) return { s: pl.settings, save: () => pl.saveData(pl.settings) };
        const dp = normalizePath(`${app.vault.configDir}/plugins/${id}/data.json`);
        const dir = normalizePath(`${app.vault.configDir}/plugins/${id}`);
        if (!(await app.vault.adapter.exists(dir)) && !(await app.vault.adapter.exists(dp))) return null;
        let s = {};
        try {
          if (await app.vault.adapter.exists(dp)) s = JSON.parse(await app.vault.adapter.read(dp)) || {};
        } catch (e) {
          return null;
        }
        return { s, save: () => app.vault.adapter.write(dp, JSON.stringify(s, null, 2)) };
      };
      const coreJson = async (name, key, def) => {
        const id = name.replace('.json', '');
        const ip = app.internalPlugins && app.internalPlugins.getPluginById && app.internalPlugins.getPluginById(id);
        const opts = ip && ip.instance && ip.instance.options;
        const dp = normalizePath(`${app.vault.configDir}/${name}`);
        let s = {};
        try {
          if (await app.vault.adapter.exists(dp)) s = JSON.parse(await app.vault.adapter.read(dp)) || {};
        } catch (e) {
          /* keep {} */
        }
        const cur = (opts && opts[key]) || s[key] || def;
        return {
          cur,
          set: (v) => {
            if (opts) opts[key] = v;
            s[key] = v;
            saves.push(() => app.vault.adapter.write(dp, JSON.stringify(s, null, 2)));
          },
        };
      };
      // [current path, old default, setter]
      const items = [];
      const add = (cur, set, old) => {
        cur = cur ? normalizePath(cur) : '';
        // a fresh plugin already points into Core while its old files still sit at the root
        if (old && inCore(cur) && !get(cur) && get(old) && cur === normalizePath(`${root}/${old}`)) cur = old;
        if (cur && cur !== '/' && !inCore(cur)) items.push({ cur, set });
      };
      const s = this.settings;
      const mapEx = [];
      add(s.reviewFolder || 'Reviews', (v) => (s.reviewFolder = v), 'Reviews');
      add(s.bridgeFolder || 'Bridges', (v) => (s.bridgeFolder = v), 'Bridges');
      const tasks = await sat('neon-tasks');
      if (tasks) {
        add(tasks.s.quickTasksPath || 'Quick tasks.md', (v) => (tasks.s.quickTasksPath = v), 'Quick tasks.md');
        add(tasks.s.backupPath || 'Neon/Global tasks backup.md', (v) => (tasks.s.backupPath = v), 'Neon/Global tasks backup.md');
        saves.push(tasks.save);
      }
      const tickets = await sat('neon-tickets');
      if (tickets) {
        add(tickets.s.ticketFolder || 'Tickets', (v) => (tickets.s.ticketFolder = v), 'Tickets');
        saves.push(tickets.save);
      }
      const time = await sat('neon-time');
      if (time) {
        add(time.s.logFolder || 'Time Log', (v) => (time.s.logFolder = v), 'Time Log');
        saves.push(time.save);
      }
      const daily = await coreJson('daily-notes.json', 'folder', '');
      if (daily.cur) add(daily.cur, daily.set);
      const tpl = await coreJson('templates.json', 'folder', '');
      add(tpl.cur || 'Templates', (v) => (tpl.cur ? tpl.set(v) : null));
      for (const p of s.excludeFolders.split(',').map((x) => x.trim()).filter(Boolean)) add(p, (v) => mapEx.push([normalizePath(p), v]));
      for (const p of ['Neon Deck Guide.md', 'Welcome.md']) add(p, () => null);

      // the same folder can come from two places (templates + excluded)
      const seen = new Map();
      for (const it of items) {
        if (!seen.has(it.cur)) seen.set(it.cur, []);
        seen.get(it.cur).push(it.set);
      }
      let moved = 0;
      const clash = [];
      // nothing at the new place yet: move the old Core folder as a whole, so images and other files come along
      if (from && get(from) instanceof TFolder && !get(root) && !root.startsWith(from + '/')) {
        await ensureFolder(app, root.split('/').slice(0, -1).join('/'));
        await app.fileManager.renameFile(get(from), root);
        moved++;
      }
      for (const [cur, sets] of seen) {
        const target = targetOf(cur);
        const f = get(cur);
        if (f && get(target)) {
          clash.push(cur);
          continue;
        }
        if (f) {
          const parent = f.parent;
          await ensureFolder(app, target.slice(0, target.lastIndexOf('/')));
          await app.fileManager.renameFile(f, target);
          moved++;
          // drop a folder the move left empty (e.g. Neon/ after its backup moved)
          if (parent && parent.path !== '/' && !inCore(parent.path) && parent.children && !parent.children.length) await app.vault.delete(parent, true);
        }
        for (const set of sets) set(target);
      }
      if (mapEx.length) {
        s.excludeFolders = s.excludeFolders
          .split(',')
          .map((x) => {
            const hit = mapEx.find(([a]) => a === normalizePath(x.trim()));
            return hit ? hit[1] : x.trim();
          })
          .filter(Boolean)
          .join(', ');
      }
      await ensureFolder(app, root);
      s.coreTidied = true;
      if (!clash.length) s.coreFrom = '';
      this._ex = null;
      await this.saveSettings();
      for (const fn of saves) await fn();
      if (moved || manual) new Notice(moved ? `Neon Deck: moved ${moved} item${moved === 1 ? '' : 's'} into ${root}/.` + (clash.length ? ` Skipped (already in ${root}): ${clash.join(', ')}.` : '') : `Neon Deck: everything is already in ${root}/.`, 8000);
      else if (clash.length) new Notice(`Neon Deck: not moved, already in ${root}/: ${clash.join(', ')}`, 8000);
    } catch (e) {
      console.error('Neon Deck: tidy into Core', e);
      new Notice('Neon Deck: could not move everything into the Core folder. See the console.');
    } finally {
      this._tidying = false;
    }
  },

});
