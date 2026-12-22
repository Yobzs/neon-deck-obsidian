/* ---- Neon Deck 2: one plugin; each module is a child Plugin ------------------------
 * The former six plugins run unchanged as children (same command ids, view types and data).
 * Obsidian's own Plugin/Component lifecycle removes everything a child registered when it
 * stops, so a module can be switched off at runtime without leaks. NEON_MODULES is filled
 * in by the build (tools/build.mjs). */
// a copy of each module's data.json outside the plugin folder: replacing that folder on update deletes data.json (issue 73)
const KEEP_DIR = 'neon-deck-data';
const KERNEL_FILE = 'modules.json'; // { off: { 'neon-time': true }, starts: unfinished starts in a row, safe: bool }

/** Whole, readable JSON object? (a data file cut off halfway is not) */
function isJson(text) {
  try {
    const v = JSON.parse(text);
    return !!v && typeof v === 'object';
  } catch (e) {
    return false;
  }
}

class NeonMother extends Plugin {
  async onload() {
    this.modules = new Map(); // id -> running child plugin
    this.failed = new Map(); // id -> error message
    this.state = Object.assign({ off: {}, starts: 0, safe: false }, await this.readState());
    // one unfinished start also happens when the computer shuts down or Obsidian is closed by force: only two in a row are a crash
    const crashed = this.state.starts >= 2;
    this.state.starts = crashed ? 0 : (this.state.starts || 0) + 1;
    delete this.state.starting; // up to 2.5.2
    if (crashed) this.state.safe = true; // stays on until turned off in settings
    // coming from 1.x (old plugin data present): keep the hotkeys 1.x set by default, once
    this.upgrading = !this.state.keysKept && (await Promise.all(NEON_MODULES.map((m) => this.app.vault.adapter.exists(`${this.app.vault.configDir}/plugins/${m.id}/data.json`)))).some(Boolean);
    this.state.keysKept = true;
    await this.writeState();
    this.addSettingTab(new NeonModulesTab(this.app, this));
    this.addCommand({ id: 'safe-mode', name: 'Restart in safe mode (modules off)', callback: () => this.setSafe(true) });
    if (crashed || this.state.safe) {
      new Notice(crashed ? 'Neon Deck did not finish starting twice in a row: safe mode, modules are off. Turn safe mode off in Settings → Neon Deck modules.' : 'Neon Deck safe mode: modules are off.', 0);
    } else for (const m of NEON_MODULES) await this.start(m);
    // modules finish starting asynchronously: only call the start done once the workspace is ready
    this.app.workspace.onLayoutReady(() => (this.doneTimer = window.setTimeout(() => this.startDone(), 3000)));
  }
  onunload() {
    // a normal unload (quit, reload, switched off) is not a crash, however soon after the start
    window.clearTimeout(this.doneTimer);
    this.startDone();
  }
  startDone() {
    if (!this.state.starts) return;
    this.state.starts = 0;
    return this.writeState();
  }
  /** Core API for the modules (same object Neon Deck 1.x exposed). */
  get api() {
    const deck = this.modules.get('neon-deck');
    return (deck && deck.api) || null;
  }
  isOn(id) {
    return !this.state.off[id];
  }
  async start(m) {
    if (this.modules.has(m.id) || !this.isOn(m.id)) return;
    // the old separate plugin is still on: never run two copies
    if (m.id !== 'neon-deck' && this.app.plugins.enabledPlugins.has(m.id)) {
      this.failed.set(m.id, `turn off the old "${m.old}" plugin, then reload`);
      new Notice(`${m.name} is now part of Neon Deck. Turn off the old ${m.old} plugin in Community plugins, then reload.`, 0);
      return;
    }
    const dir = m.id === 'neon-deck' ? this.manifest.dir : `${this.manifest.dir}/${m.id.replace('neon-', '')}`;
    try {
      await this.adoptData(m.id, dir);
      const child = new m.cls(this.app, { ...this.manifest, id: m.id, name: m.name, dir });
      const save = child.saveData;
      child.saveData = async (data) => {
        await save.call(child, data);
        await this.keepData(m.id, JSON.stringify(data));
      };
      // no default hotkeys (community rule); people upgrading from 1.x get them as their own, once
      const add = child.addCommand;
      child.addCommand = (c) => {
        if (c.hotkeys) {
          if (this.upgrading) this.keepHotkey(`${m.id}:${c.id}`, c.hotkeys);
          delete c.hotkeys;
        }
        return add.call(child, c);
      };
      // a failing start stops only this module
      const load = child.onload;
      child.onload = async () => {
        try {
          await load.call(child);
        } catch (e) {
          console.error(`Neon Deck: ${m.name} failed to start`, e);
          this.failed.set(m.id, String((e && e.message) || e));
          new Notice(`Neon Deck: ${m.name} failed to start and was stopped. Details in the console.`);
          window.setTimeout(() => this.stop(m.id), 0);
        }
      };
      // and a failing stop must not keep the other modules (and their views and commands) from stopping
      const unload = child.onunload;
      child.onunload = () => {
        try {
          unload.call(child);
        } catch (e) {
          console.error(`Neon Deck: ${m.name} did not stop cleanly`, e);
        }
      };
      this.modules.set(m.id, child);
      this.failed.delete(m.id);
      this.addChild(child); // runs child.load() -> onload()
    } catch (e) {
      console.error(`Neon Deck: ${m.name} failed to start`, e);
      this.failed.set(m.id, String((e && e.message) || e));
    }
  }
  stop(id) {
    const child = this.modules.get(id);
    if (!child) return;
    this.modules.delete(id);
    this.removeChild(child); // runs child.unload() -> onunload() + every register() cleanup
  }
  async setOn(id, on) {
    if (on) delete this.state.off[id];
    else this.state.off[id] = true;
    await this.writeState();
    const m = NEON_MODULES.find((x) => x.id === id);
    if (on) await this.start(m);
    else this.stop(id);
  }
  async setSafe(on) {
    this.state.safe = on;
    await this.writeState();
    new Notice(on ? 'Neon Deck: safe mode on. Reload Obsidian (or the plugin) to apply.' : 'Neon Deck: safe mode off. Reload to start the modules.');
  }
  /** A 1.x default hotkey becomes the user's own (unless they already set one for that command). */
  keepHotkey(id, keys) {
    const hm = this.app.hotkeyManager;
    if (!hm || !hm.setHotkeys || hm.getHotkeys(id)) return;
    hm.setHotkeys(id, keys);
    if (hm.save) hm.save();
  }
  keepPath(id) {
    return normalizePath(`${this.app.vault.configDir}/${KEEP_DIR}/${id}.json`);
  }
  async keepData(id, text) {
    const fs = this.app.vault.adapter;
    const dir = normalizePath(`${this.app.vault.configDir}/${KEEP_DIR}`);
    try {
      if (!(await fs.exists(dir))) await fs.mkdir(dir);
      await fs.write(this.keepPath(id), text);
    } catch (e) {
      console.error('Neon Deck: could not keep a copy of module data', e);
    }
  }
  /** Before a module starts: refresh the kept copy of its data, or bring the data back from it when the plugin
   *  folder was replaced; on the very first start, copy the settings of the old 1.x plugin (never move or delete it). */
  async adoptData(id, dir) {
    const fs = this.app.vault.adapter;
    if (!(await fs.exists(dir))) await fs.mkdir(dir);
    const file = `${dir}/data.json`;
    if (await fs.exists(file)) {
      const text = await fs.read(file);
      if (isJson(text)) return this.keepData(id, text);
      // damaged (e.g. cut off by a crash): never copy it over the good copy; set it aside for a look
      await fs.write(`${dir}/data.damaged.json`, text);
      await fs.remove(file);
    }
    if (await fs.exists(this.keepPath(id))) {
      const kept = await fs.read(this.keepPath(id));
      if (isJson(kept)) {
        await fs.write(file, kept);
        new Notice(`Neon Deck: the saved data of ${id} was missing or damaged and was restored from its copy.`, 0);
      }
      return;
    }
    if (id === 'neon-deck') return;
    const old = normalizePath(`${this.app.vault.configDir}/plugins/${id}/data.json`);
    if (await fs.exists(old)) {
      await fs.write(`${dir}/data.json`, await fs.read(old));
    }
  }
  async readState() {
    try {
      return JSON.parse(await this.app.vault.adapter.read(`${this.manifest.dir}/${KERNEL_FILE}`));
    } catch (e) {
      return {};
    }
  }
  async writeState() {
    try {
      await this.app.vault.adapter.write(`${this.manifest.dir}/${KERNEL_FILE}`, JSON.stringify(this.state, null, 2));
    } catch (e) {
      console.error('Neon Deck: could not save which modules are on', e); // a read-only folder must not stop the start
    }
  }
}

/** Settings: one switch per module, with its state. Each module keeps its own settings tab. */
class NeonModulesTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    // its own id: the Deck module's settings tab already uses 'neon-deck'
    this.id = 'neon-deck-modules';
    this.name = 'Neon Deck modules';
  }
  display() {
    const p = this.plugin;
    const el = this.containerEl;
    el.empty();
    el.addClass('nd-settings');
    new Setting(el).setName('Modules').setHeading();
    for (const m of NEON_MODULES) {
      const why = p.failed.get(m.id);
      const state = p.modules.has(m.id) ? 'running' : why ? `stopped: ${why}` : p.state.safe ? 'off (safe mode)' : 'off';
      new Setting(el)
        .setName(m.name)
        .setDesc(`${m.desc} · ${state}`)
        .addToggle((t) =>
          t.setValue(p.isOn(m.id)).onChange(async (v) => {
            await p.setOn(m.id, v);
            this.display();
          }),
        );
    }
    new Setting(el)
      .setName('Safe mode')
      .setDesc('Start with every module off. Turns on by itself when Neon Deck did not finish starting twice in a row.')
      .addToggle((t) => t.setValue(p.state.safe).onChange((v) => p.setSafe(v)));
    madeWith(el, 'Neon Deck');
  }
}
