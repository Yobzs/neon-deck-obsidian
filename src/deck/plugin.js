/* ------------------------------------------------------------------ */
/* Plugin                                                              */
/* ------------------------------------------------------------------ */

class NeonDeck extends Plugin {
  async onload() {
    await this.loadSettings();
    this.wordCache = new Map();
    this.lookListeners = new Set();
    this.widgets = new Map();
    this.captures = new Map();
    // Quick save: numbers and bits of info for today only, listed in the Quick capture box (issue 61)
    this.registerCapture({ id: 'save', label: 'Quick save', short: 'Save', icon: 'bookmark', order: 40, run: (v) => this.addQuickSave(v) });
    this.facts = new Map();
    this.activity = new Map(); // id -> () => [{ t, kind, text, src, status?, open? }] (Recently done log)
    this.actions = new Map();
    this.weekLines = new Map();
    this.excludes = new Map();
    this.services = new Map();
    this.dragging = null;
    this.api = this.buildApi();
    this.loadFonts();
    this.applyLook();

    this.registerView(VIEW_DASH, (leaf) => new DashboardView(leaf, this));
    this.registerView(VIEW_CARDS, (leaf) => new CardsView(leaf, this));
    this.registerView(VIEW_GRAPH, (leaf) => new GraphView(leaf, this));
    for (const [v, d] of [[VIEW_DASH, 'dashboard'], [VIEW_CARDS, 'cards'], [VIEW_GRAPH, 'graph']]) this.registerHoverLinkSource(v, { display: `Neon Deck ${d}`, defaultMod: true });

    this.addRibbonIcon('layout-dashboard', 'Neon Deck dashboard', () => this.activate(VIEW_DASH, 'tab'));
    this.addRibbonIcon('layout-grid', 'Card explorer', () => this.activate(VIEW_CARDS, 'tab'));
    this.addRibbonIcon('waypoints', 'Note graph', () => this.openGraph('notes'));

    const cmds = [
      ['open-dashboard', 'Open dashboard', () => this.activate(VIEW_DASH, 'tab')],
      ['open-cards', 'Open card explorer (tab)', () => this.activate(VIEW_CARDS, 'tab')],
      ['open-cards-sidebar', 'Open card explorer (sidebar)', () => this.activate(VIEW_CARDS, 'left')],
      ['open-graph', 'Open note graph', () => this.openGraph('notes')],
      ['graph-active-note', 'Note graph of active note', () => this.openGraph('notes', 'note')],
      ['open-today', 'Open today’s daily note', () => this.openToday()],
      ['choose-look', 'Choose look…', () => new LookPicker(this).open()],
      ['toggle-light-dark', 'Toggle light / dark mode', () => this.toggleLightDark()],
      ['next-theme', 'Next theme', () => this.setLook({ theme: THEMES[(THEMES.indexOf(this.settings.theme) + 1) % THEMES.length] }, true)],
      ['next-pattern', 'Next pattern', () => this.setLook({ pattern: PATTERNS[(PATTERNS.indexOf(this.activePattern()) + 1) % PATTERNS.length] }, true)],
      ['weekly-review', 'Create / open this week’s review', () => this.weeklyReview()],
      ['tidy-core', 'Move Neon files into the Core folder', () => this.tidyIntoCore(true)],
    ];
    for (const [id, name, callback] of cmds) this.addCommand({ id, name, callback });
    // hidden while Neon Tasks is on: it brings its own New note command
    this.addCommand({
      id: 'new-note',
      name: 'New note',
      checkCallback: (checking) => {
        if (this.services.has('newNote')) return false;
        if (!checking) this.newNote(this.currentFolder());
        return true;
      },
    });
    this.addCommand({
      id: 'quick-capture',
      name: 'Quick capture',
      hotkeys: [{ modifiers: ['Mod', 'Shift'], key: ' ' }],
      callback: () => new QuickCaptureModal(this).open(),
    });
    this.addCommand({
      id: 'mark-revisited',
      name: 'Mark current note as revisited',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!f) return false;
        if (!checking) {
          this.markSeen(f.path);
          new Notice('✦ Marked as revisited');
        }
        return true;
      },
    });

    // last, so Alt+1..4 stay Task, Global task, Ticket, Time entry as in the spec
    this.addSettingTab(new NeonSettingTab(this.app, this));
    this.registerEvent(
      this.app.workspace.on('file-open', (f) => {
        if (!f) return;
        this.lastFile = f;
        this.markSeen(f.path, true);
        this.noteIn(f);
      }),
    );
    this.registerEvent(
      this.app.vault.on('rename', (f, old) => {
        this.wordCache.delete(old);
        const seen = this.settings.seen;
        if (seen[old]) {
          seen[f.path] = seen[old];
          delete seen[old];
          this.saveSoon();
        }
        if (f instanceof TFolder) this.renamePins(old, f.path);
        else if (this.settings.pinOrder.includes(old)) {
          this.settings.pinOrder = this.settings.pinOrder.map((p) => (p === old ? f.path : p));
          this.saveSoon();
        }
      }),
    );
    this.registerEvent(
      this.app.vault.on('delete', (f) => {
        this.wordCache.delete(f.path);
        if (f instanceof TFolder) this.dropFolder(f.path);
        if (this.settings.seen[f.path]) {
          delete this.settings.seen[f.path];
          this.saveSoon();
        }
        if (this.settings.pinOrder.includes(f.path)) {
          this.settings.pinOrder = this.settings.pinOrder.filter((p) => p !== f.path);
          this.saveSoon();
        }
      }),
    );
    this.registerDomEvent(window, 'focus', () => this.emitLook());
    this.app.workspace.onLayoutReady(() => this.onReady());
  }

  onunload() {
    if (this._saveSoon) (this._saveSoon.cancel(), this.saveSettings()); // don't lose the last 4 s of changes
    if (this.fontStyle) this.fontStyle.remove();
    drainPatternPool(); // pooled pattern contexts (pattern.js)
    document.body.removeClass('nd-themed', ...THEMES.map((x) => `nd-theme-${x}`));
    this.app.workspace.trigger('neon-deck:core-unloaded');
  }

  async loadSettings() {
    const raw = (await this.loadData()) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, raw);
    const s = this.settings;
    if (!Array.isArray(s.pinnedFolders)) s.pinnedFolders = [];
    if (!Array.isArray(s.pinOrder)) s.pinOrder = [];
    if (!s.folderColors || typeof s.folderColors !== 'object') s.folderColors = {};
    for (const [k, v] of Object.entries(s.folderColors)) if (!FOLDER_COLOR_RE.test(String(v))) delete s.folderColors[k];
    if (!s.seen || typeof s.seen !== 'object') s.seen = {};
    if ((raw.settingsVersion || 0) < 3) {
      // 1.2 -> 1.3: style "intensity" becomes a theme; glass/random are gone
      s.theme = raw.intensity === 'calm' ? 'calm' : 'marathon';
      for (const k of OLD_KEYS) delete s[k];
      s.settingsVersion = 3;
      await this.saveData(s);
    }
    // 1.6.6: the sidebar sorts by the `created` property by default (item 25); moved once
    if ((s.sortRule || 0) < 1) {
      if (s.cardSort === 'modified') s.cardSort = 'created-prop';
      s.sortRule = 1;
    }
    if (!THEMES.includes(s.theme)) s.theme = 'marathon';
    if (s.pattern === 'circuit' || s.pattern === 'shard') s.pattern = 'prism'; // 2.0.4: Circuit (and the short-lived Shard) became Prism
    if (s.pattern !== 'auto' && !PATTERNS.includes(s.pattern)) s.pattern = 'auto';
    if (!STRENGTHS.includes(s.patternStrength)) s.patternStrength = 'subtle';
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
  saveSoon() {
    if (!this._saveSoon) this._saveSoon = debounce(() => this.saveSettings(), 4000, true);
    this._saveSoon();
  }

  /* API for Neon Tasks / Tickets / Time ------------------------------------ */
  buildApi() {
    const p = this;
    const changed = (ev) => p.app.workspace.trigger(ev);
    return {
      version: ND_VERSION,
      registerWidget(def) {
        p.widgets.set(def.id, def);
        changed('neon-deck:slots-changed');
      },
      unregisterWidget(id) {
        if (p.widgets.delete(id)) changed('neon-deck:slots-changed');
      },
      registerCapture(def) {
        p.registerCapture(def);
        changed('neon-deck:captures-changed');
      },
      unregisterCapture(id) {
        if (p.captures.delete(id)) changed('neon-deck:captures-changed');
      },
      registerFacts(id, fn) {
        p.facts.set(id, fn);
        changed('neon-deck:facts-changed');
      },
      unregisterFacts(id) {
        p.facts.delete(id);
      },
      factsChanged: () => changed('neon-deck:facts-changed'),
      /** Recently done: a module offers its log (ticked tasks, tickets set to Done/Waiting); the Deck only merges and draws */
      registerActivity(id, fn) {
        p.activity.set(id, fn);
        changed('neon-deck:activity-changed');
      },
      unregisterActivity(id) {
        if (p.activity.delete(id)) changed('neon-deck:activity-changed');
      },
      activityChanged: () => changed('neon-deck:activity-changed'),
      registerAction(def) {
        p.actions.set(def.id, def);
        changed('neon-deck:slots-changed');
      },
      unregisterAction(id) {
        if (p.actions.delete(id)) changed('neon-deck:slots-changed');
      },
      registerWeekLine(id, fn) {
        p.weekLines.set(id, fn);
      },
      unregisterWeekLine(id) {
        p.weekLines.delete(id);
      },
      registerExcluded(id, fn) {
        p.excludes.set(id, fn);
      },
      unregisterExcluded(id) {
        p.excludes.delete(id);
      },
      /** named services, e.g. 'newNote' from Neon Tasks, 'newTicket' from Neon Tickets */
      provide(name, fn) {
        p.services.set(name, fn);
      },
      unprovide(name) {
        p.services.delete(name);
      },
      service: (name) => p.services.get(name) || null,
      openFile: (f, e, line) => openFile(p.app, f, e, line),
      bindFileMouse: (el, f, view) => p.bindFileMouse(el, f, view),
      /** the live dashboard pattern behind any element; returns { kick, destroy } */
      mountPattern: (host, scroller, cardSel) => new PatternLayer(p, host, scroller, cardSel),
      fileMenu: (f, e, extra) => p.fileMenu(f, e, extra),
      onLook: (fn) => p.onLook(fn),
      theme: () => p.settings.theme,
    };
  }
  registerCapture(def) {
    this.captures.set(def.id, def);
  }
  /** Today's Quick saves, newest first; a new day starts empty. */
  quickSaves() {
    const today = dayKey();
    const qs = this.settings.quickSave;
    if (!qs || qs.day !== today || !Array.isArray(qs.items)) this.settings.quickSave = { day: today, items: [] };
    return this.settings.quickSave.items;
  }
  async addQuickSave(text) {
    this.quickSaves().unshift({ text, t: Date.now() });
    await this.saveSettings();
    new Notice('Saved for today · open Quick capture to see it');
  }
  async removeQuickSave(item) {
    const items = this.quickSaves();
    if (items.includes(item)) items.splice(items.indexOf(item), 1);
    await this.saveSettings();
  }
  /** A short fade-and-rise when the main pane shows another note: switching notes or switching to a note's tab
   *  (not when the same note opens again in the same tab, not in sidebars). */
  noteIn(f, retried) {
    if (prefersReducedMotion()) return;
    const ws = this.app.workspace;
    const leaf = ws.getMostRecentLeaf(ws.rootSplit);
    if (!leaf || !(leaf.view instanceof obsidian.MarkdownView) || leaf.view.file !== f) {
      // a tab that showed another view (dashboard, cards) gets its note view only after file-open
      if (!retried) window.requestAnimationFrame(() => this.noteIn(f, true));
      return;
    }
    const last = this.noteLast;
    if (last && last.leaf === leaf && last.path === f.path) return;
    this.noteLast = { leaf, path: f.path };
    const el = leaf.view.contentEl;
    el.removeClass('nd-note-in');
    void el.offsetWidth; // restart the animation when notes switch quickly
    el.addClass('nd-note-in');
    // only our own animation: Obsidian's inner 'node-inserted' animationend bubbles up here too
    const done = (e) => e.animationName === 'nd-note-in' && (el.removeClass('nd-note-in'), el.removeEventListener('animationend', done));
    el.addEventListener('animationend', done);
  }
  captureTargets() {
    return [...this.captures.values()].sort((a, b) => (a.order ?? 50) - (b.order ?? 50));
  }

  loadFonts() {
    if (this.manifest.fontsInCss) return; // Neon Deck 2: the fonts are inside styles.css
    const dir = this.manifest.dir;
    const url = (f) => this.app.vault.adapter.getResourcePath(normalizePath(`${dir}/fonts/${f}`));
    const face = (family, file) => `@font-face{font-family:"${family}";src:url("${url(file)}") format("truetype");font-weight:100 900;font-style:normal;font-display:swap;}`;
    this.fontStyle = document.head.createEl('style', { attr: { id: 'neon-deck-fonts' } });
    this.fontStyle.textContent = [face('Unbounded', 'Unbounded.ttf'), face('Space Grotesk', 'SpaceGrotesk.ttf'), face('JetBrains Mono', 'JetBrainsMono.ttf')].join('\n');
  }

  /* look: theme + pattern -------------------------------------------------- */
  activePattern() {
    const s = this.settings;
    return s.pattern === 'auto' ? THEME_PATTERN[s.theme] || 'none' : s.pattern;
  }
  applyLook() {
    const b = document.body;
    b.addClass('nd-themed');
    for (const t of THEMES) b.toggleClass(`nd-theme-${t}`, this.settings.theme === t);
  }
  async setLook(patch, notify) {
    Object.assign(this.settings, patch);
    this.applyLook();
    await this.saveSettings();
    this.app.workspace.trigger('css-change');
    this.emitLook();
    if (notify) new Notice(`${THEME_LABEL[this.settings.theme]} · ${PATTERN_LABEL[this.activePattern()]}`);
  }
  onLook(fn) {
    this.lookListeners.add(fn);
    return () => this.lookListeners.delete(fn);
  }
  emitLook() {
    for (const fn of this.lookListeners) fn();
  }
  isDark() {
    return document.body.hasClass('theme-dark');
  }
  toggleLightDark() {
    const next = this.isDark() ? 'moonstone' : 'obsidian';
    const app = this.app;
    try {
      if (typeof app.changeTheme === 'function') app.changeTheme(next);
      else if (typeof app.setTheme === 'function') app.setTheme(next);
      else throw new Error('no theme api');
      if (app.vault && typeof app.vault.setConfig === 'function') app.vault.setConfig('theme', next);
    } catch (_) {
      document.body.toggleClass('theme-dark', next === 'obsidian');
      document.body.toggleClass('theme-light', next === 'moonstone');
    }
    app.workspace.trigger('css-change');
    this.emitLook();
  }

}
