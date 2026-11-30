Object.assign(NeonTasks.prototype, {
  /* collecting tasks ----------------------------------------------------- */
  isTaskSource(f, cache) {
    if (isTicketCache(cache)) return false;
    return fmTags(cache && cache.frontmatter).includes('tasks');
  },
  /**
   * Open tasks from tagged notes, Quick tasks and daily notes up to today (every age: the Today tab shows all
   * carried tasks; the widget cuts them at carryDays). One result per change, shared by the widget and the
   * Today tab; a note is only re-read when its mtime or size changed.
   */
  async collectTasks() {
    const gen = this.taskGen || 0;
    const day = dayKey();
    if (!this._tasks || this._tasks.gen !== gen || this._tasks.day !== day) this._tasks = { gen, day, promise: this.collectAll() };
    return (await this._tasks.promise).slice();
  },
  async collectAll() {
    const app = this.app;
    const today = moment().startOf('day');
    const todayKey = dayKey(today);
    const sources = new Map();
    for (const f of app.vault.getMarkdownFiles()) {
      const cache = app.metadataCache.getFileCache(f);
      if (!cache || !cache.listItems) continue;
      if (isTicketCache(cache)) continue;
      if (this.isTaskSource(f, cache) || f.path === this.quickPath()) {
        sources.set(f.path, { f, cache, daily: null });
        continue;
      }
      const d = dailyDateOf(app, f);
      if (d && !d.isAfter(today) && cache.listItems.some((li) => li.task === ' ')) sources.set(f.path, { f, cache, daily: d });
    }
    const files = (this.taskFiles = this.taskFiles || new Map());
    for (const p of files.keys()) if (!sources.has(p)) files.delete(p);
    const out = [];
    for (const { f, cache, daily } of sources.values()) {
      const lis = cache.listItems.filter((li) => li.task === ' ');
      if (!lis.length) continue;
      let ent = files.get(f.path);
      if (!ent || ent.mtime !== f.stat.mtime || ent.size !== f.stat.size) {
        const lines = (await app.vault.cachedRead(f)).split('\n');
        ent = { mtime: f.stat.mtime, size: f.stat.size, lines: new Map(lis.map((li) => [li.position.start.line, lines[li.position.start.line] || ''])) };
        files.set(f.path, ent);
      }
      const carried = daily && !daily.isSame(today, 'day') ? daily : null;
      for (const li of lis) {
        const ln = li.position.start.line;
        if (!ent.lines.has(ln)) {
          ent.mtime = -1; // the cache moved on without a new mtime: read again next time
          continue;
        }
        const line = ent.lines.get(ln).replace(/\r$/, '');
        const m = line.match(TASK_LINE_RE);
        if (!m || !m[1].trim()) continue;
        const raw = m[1];
        const { due, group } = taskGroup(raw, daily, todayKey);
        out.push({ file: f, line: ln, raw, due, group, carried, carriedKey: carried ? dayKey(carried) : null, display: taskDisplay(raw), quick: f.path === this.quickPath() });
      }
    }
    out.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || b.file.stat.mtime - a.file.stat.mtime || a.line - b.line);
    this.sourcePaths = new Set(sources.keys());
    return out;
  },
  /**
   * Tasks ticked right in notes between from and to (ms), for the Work report: a ✅ date in range, or a ticked
   * line in a daily note of a day in range. Only notes changed since `from` are read.
   */
  async doneInRange(from, to) {
    const app = this.app;
    const fromKey = dayKey(from);
    const toKey = dayKey(to);
    const out = [];
    for (const f of app.vault.getMarkdownFiles()) {
      if (f.stat.mtime < from) continue;
      const cache = app.metadataCache.getFileCache(f);
      const lis = cache && cache.listItems ? cache.listItems.filter((li) => li.task && li.task.toLowerCase() === 'x') : [];
      if (!lis.length || isTicketCache(cache)) continue;
      const d = dailyDateOf(app, f);
      const dk = d ? dayKey(d) : null;
      const lines = (await app.vault.cachedRead(f)).split('\n');
      for (const li of lis) {
        const m = (lines[li.position.start.line] || '').match(/^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[[xX]\]\s+(.*)$/);
        if (!m) continue;
        const k = (m[1].match(/✅\s*(\d{4}-\d{2}-\d{2})/u) || [])[1] || dk;
        if (!k || k < fromKey || k > toKey) continue;
        out.push({ t: Math.max(from, Math.min(moment(k).hour(12).valueOf(), to)), kind: 'task', text: taskMetaless(m[1]) });
      }
    }
    return out;
  },
  quickPath() {
    const p = this.settings.quickTasksPath;
    return normalizePath(p.endsWith('.md') ? p : p + '.md');
  },
  async addQuickTask(text) {
    text = String(text || '').trim();
    if (!text) return;
    // shown at once; the real row takes its place once Obsidian has indexed the note
    const pend = { text, at: Date.now() };
    (this.pendingQuick = this.pendingQuick || []).push(pend);
    this.emit();
    try {
      await this.writeQuickTask(text);
    } catch (e) {
      console.error('Neon Tasks: could not add task', e);
      new Notice('Could not add the task');
      this.pendingQuick = this.pendingQuick.filter((x) => x !== pend);
      this.emit();
    }
  },
  async writeQuickTask(text) {
    const path = this.quickPath();
    let f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) {
      await ensureFolder(this.app, path.split('/').slice(0, -1).join('/'));
      f = await this.app.vault.create(path, `---\ntags:\n  - tasks\n---\n# Quick tasks\n\nAdded from the dashboard. Stays until ticked.\n\n`);
    }
    await writeNote(this.app, f, (d) => d.replace(/\s*$/, '') + `\n- [ ] ${text}\n`);
  },
  /** Rewrite one open task line in its note (item 15); the line must still be the task that was shown. */
  async editTask(t, raw) {
    let ok = false;
    await writeNote(this.app, t.file, (data) => {
      const lines = data.split('\n');
      const l = lines[t.line];
      if (l === undefined || !/\[ \]/.test(l) || !l.includes(t.raw)) return data;
      lines[t.line] = l.replace(t.raw, () => raw);
      ok = true;
      return lines.join('\n');
    });
    if (!ok) new Notice('That task changed in the meantime — refreshed');
    return ok;
  },
  /** Remove the task's line from its note; returns the removed line (for Undo), or null when it changed meanwhile. */
  async deleteTask(t) {
    let gone = null;
    await writeNote(this.app, t.file, (data) => {
      const lines = data.split('\n');
      const l = lines[t.line];
      if (l === undefined || !/\[ \]/.test(l) || !l.includes(t.raw)) return data;
      gone = lines.splice(t.line, 1)[0];
      return lines.join('\n');
    });
    if (gone == null) new Notice('That task changed in the meantime — refreshed');
    return gone;
  },
  async completeTask(t) {
    const stamp = this.settings.stampDone ? ` ✅ ${dayKey()}` : '';
    let ok = false;
    await writeNote(this.app, t.file, (data) => {
      const lines = data.split('\n');
      const l = lines[t.line];
      // the line must still be this open task (the note may have changed since the list was drawn)
      if (l === undefined || !/\[ \]/.test(l) || !l.includes(t.raw)) return data;
      const cr = l.endsWith('\r') ? '\r' : '';
      const body = cr ? l.slice(0, -1) : l;
      lines[t.line] = body.replace('[ ]', '[x]') + stamp + cr;
      ok = true;
      return lines.join('\n');
    });
    if (ok) this.logDone(t.display, t.file.path, t.due);
    else new Notice('That task changed in the meantime — refreshed');
    return ok;
  },

});
