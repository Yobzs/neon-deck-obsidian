/* the cursor hops over neon-cards blocks, or Live Preview would show their source (issue 87) */
let nrCm = null;
try {
  nrCm = require('@codemirror/state'); // provided by Obsidian at runtime
} catch (e) {
  console.error('Neon Research: card block guard needs @codemirror/state', e);
}
const cardBlockCache = new WeakMap();
/** [from, to] of every neon-cards block in a CodeMirror doc. */
function cardBlockRanges(doc) {
  if (cardBlockCache.has(doc)) return cardBlockCache.get(doc);
  // shortcut: one pass over the lines per changed doc (same as the callout locks); use the syntax tree if huge notes lag
  const out = [];
  let open = null; // line where a fence opened; .cards when it is a neon-cards fence
  for (let i = 1; i <= doc.lines; i++) {
    const l = doc.line(i);
    if (!/^\s*(```|~~~)/.test(l.text)) continue;
    if (!open) open = { from: l.from, cards: CARD_FENCE_RE.test(l.text) };
    else {
      if (open.cards) out.push([open.from, l.to]);
      open = null;
    }
  }
  if (open && open.cards) out.push([open.from, doc.length]); // unclosed block runs to the end
  cardBlockCache.set(doc, out);
  return out;
}

/* ---- plugin ------------------------------------------------------------------ */
class NeonResearch extends Plugin {
  async onload() {
    const raw = (await this.loadData()) || {};
    this.settings = Object.assign({}, NR_DEFAULTS, raw);
    if (!Array.isArray(this.settings.open)) this.settings.open = [];
    this.settings.researchTopics = normalizeResearchTopics(this.settings.researchTopics);
    if (!this.settings.cards || typeof this.settings.cards !== 'object') this.settings.cards = {};
    if (pruneCardHistory(this.settings.cards, Date.now())) this.saveSoon();
    const s = this.settings;
    if (!Array.isArray(s.roots) || !s.roots.length) s.roots = [{ name: 'Research', path: normalizePath(s.root || NR_DEFAULTS.root) }, { name: 'School', path: 'Learning/School' }];
    s.roots = s.roots.filter((r) => r && typeof r.path === 'string' && r.path.trim()).map((r) => ({ name: String(r.name || r.path.split('/').pop()), path: normalizePath(r.path) }));
    if (!s.roots.length) s.roots = [{ name: 'Research', path: NR_DEFAULTS.root }];
    if (!(s.activeRoot >= 0 && s.activeRoot < s.roots.length)) s.activeRoot = 0;
    s.root = s.roots[0].path;
    this.cardCache = new Map(); // path -> { text, cards }: each note is parsed once per change
    this.listeners = new Set();
    this.cardText = new Map();
    this.registerView(VIEW_RESEARCH, (leaf) => new ResearchView(leaf, this));
    this.addRibbonIcon('library', 'Study', () => this.openTab());
    this.addCommand({ id: 'open-research', name: 'Open the Study tab', callback: () => this.openTab() });
    this.addCommand({ id: 'new-topic', name: 'New topic', callback: () => this.newTopic(this.rootFolder()) });
    this.addCommand({ id: 'quiz-all', name: 'Quiz me…', callback: () => new QuizPickModal(this).open() });
    const cardCmd = (id, name, exercise) =>
      this.addCommand({
        id,
        name,
        checkCallback: (checking) => {
          const f = this.app.workspace.getActiveFile();
          if (!f || f.extension !== 'md' || !this.inRoot(f)) return false;
          if (!checking) new FlashcardModal(this, f, exercise).open();
          return true;
        },
      });
    cardCmd('add-flashcard', 'Add flashcard to this note', false);
    cardCmd('add-exercise', 'Add exercise to this note', true);
    // cards live in a neon-cards block: in the file, never on the page (issue 56)
    this.registerMarkdownCodeBlockProcessor(CARD_BLOCK, (src, el) => el.addClass('nr-cards-block'));
    if (nrCm)
      this.registerEditorExtension(
        nrCm.EditorState.transactionFilter.of((tr) => {
          if (!tr.selection || tr.docChanged || (tr.annotation(nrCm.Transaction.userEvent) && !tr.isUserEvent('select'))) return tr;
          const ranges = cardBlockRanges(tr.newDoc);
          if (!ranges.length) return tr;
          const old = tr.startState.selection.main.head;
          let hit = false;
          const sel = tr.selection.ranges.map((r) => {
            const b = ranges.find(([f, t]) => r.head >= f && r.head <= t);
            if (!b) return r;
            hit = true;
            let h = r.head >= old ? b[1] + 1 : b[0] - 1; // past the block, in the direction of the move
            // block at the very start or end (the usual place): a cursor stays put, a selection still reaches the edge
            if (h < 0 || h > tr.newDoc.length) h = r.empty ? old : Math.max(0, Math.min(h, tr.newDoc.length));
            return nrCm.EditorSelection.range(r.empty ? h : r.anchor, h);
          });
          return hit ? [tr, { selection: nrCm.EditorSelection.create(sel, tr.selection.mainIndex), sequential: true }] : tr;
        }),
      );
    // the cards menu and side button of notes inside a section
    this.registerEvent(this.app.workspace.on('file-open', () => this.syncButtons()));
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.syncButtons()));
    this.app.workspace.onLayoutReady(() => this.syncButtons());
    this.register(() => this.app.workspace.getLeavesOfType('markdown').forEach((l) => this.dropCardButtons(l.view)));
    this.addCommand({ id: 'link-suggestions', name: 'Suggest links in this note', callback: () => this.showLinkSuggestions(true) });
    this.addSettingTab(new NeonResearchSettingTab(this.app, this));

    // status bar: "N possible links" for the open research note
    this.linkEl = this.addStatusBarItem();
    this.linkEl.addClass('nd-status', 'nr-status', 'mod-clickable');
    this.linkEl.addEventListener('click', () => this.showLinkSuggestions(true));
    this.linkEl.hide();
    const hint = debounce(() => this.updateLinkHint(), 800, true);
    this.registerEvent(this.app.workspace.on('active-leaf-change', hint));
    // quiz-card text cache, kept current from the change event (it hands over the note's text)
    this.registerEvent(
      this.app.metadataCache.on('changed', (f, data) => {
        if (!this.inRoot(f)) return;
        this.noteText(f, data);
        hint();
      }),
    );
    const anyChange = (f) => (this.inRoot(f) || f instanceof TFolder) && this.emitSoon();
    this.registerEvent(this.app.vault.on('create', anyChange));
    this.registerEvent(
      this.app.vault.on('delete', (f) => {
        for (const p of [...this.cardText.keys()]) if (p === f.path || p.startsWith(f.path + '/')) (this.cardText.delete(p), this.cardCache.delete(p));
        // quiz history of deleted notes is kept 30 days (its cards may reappear elsewhere); open state of deleted folders goes
        const ids = Object.keys(this.settings.cards).filter((id) => id.startsWith(f.path + '|') || id.startsWith(f.path + '/'));
        keepCardHistory(this.settings.cards, ids, [], Date.now());
        this.settings.open = this.settings.open.filter((x) => x !== f.path && !x.startsWith(f.path + '/'));
        this.saveSoon();
        this.emitSoon();
      }),
    );
    this.registerEvent(this.app.vault.on('rename', (f, old) => this.onRename(f, old)));
    this.registerEvent(this.app.workspace.on('neon-deck:core-ready', () => this.hookDeck()));
    this.app.workspace.onLayoutReady(async () => {
      this.hookDeck();
      this.updateLinkHint();
      await this.refreshCardText();
      this.syncButtons(); // card counts are known now
      this.emitSoon();
    });
  }
  onunload() {
    if (this._save) (this._save.cancel(), this.saveData(this.settings)); // don't lose the last 1.5 s of changes
    const api = deckApi(this.app);
    if (api) api.unregisterAction('research');
  }
  async saveSettings() {
    await this.saveData(this.settings);
  }
  saveSoon() {
    if (!this._save) this._save = debounce(() => this.saveData(this.settings), 1500, true);
    this._save();
  }
  syncButtons(file) {
    for (const l of this.app.workspace.getLeavesOfType('markdown')) if (!file || l.view.file === file) this.syncCardButton(l.view);
  }
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emitSoon() {
    if (!this._emit) this._emit = debounce(() => this.listeners.forEach((fn) => fn()), 120, true);
    this._emit();
  }
  hookDeck() {
    const api = deckApi(this.app);
    if (api) api.registerAction({ id: 'research', icon: 'library', label: 'Study', order: 45, view: VIEW_RESEARCH, run: () => this.openTab() });
  }
  openTab() {
    return activateView(this.app, VIEW_RESEARCH, 'tab');
  }

  /* ---- the tree ---- */
  /** Path of the root shown in the tab. */
  get root() {
    return this.settings.roots[this.settings.activeRoot].path;
  }
  rootFolder(path = this.root) {
    const f = this.app.vault.getAbstractFileByPath(path);
    return f instanceof TFolder ? f : null;
  }
  /** The root a file lives in (any root, not only the shown one), or null. */
  rootOf(f) {
    return (f && this.settings.roots.find((r) => f.path.startsWith(r.path + '/'))) || null;
  }
  inRoot(f) {
    return !!this.rootOf(f);
  }
  setActiveRoot(i) {
    if (i === this.settings.activeRoot || !this.settings.roots[i]) return;
    this.settings.activeRoot = i;
    this.saveSoon();
    this.listeners.forEach((fn) => fn('now')); // a click: redraw now, skip the batching delays
  }
  notesUnder(folder) {
    if (!folder) return [];
    const out = [];
    const walk = (x) => {
      for (const c of x.children || []) {
        if (c instanceof TFolder) walk(c);
        else if (c instanceof TFile && c.extension === 'md') out.push(c);
      }
    };
    walk(folder);
    return out;
  }
  researchNotes(path = this.root) {
    return this.notesUnder(this.rootFolder(path));
  }
  allNotes() {
    return this.settings.roots.flatMap((r) => this.researchNotes(r.path));
  }
  isOpen(path) {
    return this.settings.open.includes(path);
  }
  /** Remember a folder's open state without redrawing (the tree updates itself). */
  setOpen(path, open) {
    this.settings.open = this.settings.open.filter((x) => x !== path);
    if (open) this.settings.open.push(path);
    this.saveSoon();
  }
  toggleOpen(path, force) {
    const open = force != null ? force : !this.isOpen(path);
    this.settings.open = this.settings.open.filter((x) => x !== path);
    if (open) this.settings.open.push(path);
    this.saveSoon();
    this.emitSoon();
  }
}
