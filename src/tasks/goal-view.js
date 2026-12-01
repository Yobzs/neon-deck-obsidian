/* ---- One goal in its own tab (2.5.0): header, subgoals, checklist, log ---- */
const GOAL_LOG_MAX = 100; // shortcut: shows the newest 100 log lines; add "show more" when logs grow past that
const GOAL_LOG_TEXT = {
  note: (x) => x.note || 'Checked in', // 2.4.0 check-ins without a note
  sub: (x) => `Subgoal done · ${x.note}`,
  check: (x) => `Step done · ${x.note}`,
  finish: () => 'Goal finished',
  reopen: () => 'Reopened',
};
const GOAL_LOG_ICON = { note: 'pencil-line', sub: 'circle-check-big', check: 'check', finish: 'trophy', reopen: 'rotate-ccw' };

class GoalView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.navigation = true;
    this.plugin = plugin;
    this.goalId = null;
  }
  getViewType() {
    return VIEW_GOAL;
  }
  getDisplayText() {
    const g = this.goalId && this.plugin.goal(this.goalId);
    return g ? g.text : 'Goal';
  }
  getIcon() {
    return 'target';
  }
  getState() {
    return { id: this.goalId };
  }
  async setState(state, result) {
    if (state && typeof state.id === 'string' && state.id !== this.goalId) {
      this.goalId = state.id;
      this.reset();
    }
    await super.setState(state, result);
    this.retitle();
  }
  /** Tab and view header show the goal's name (updateHeader only does the tab). */
  retitle() {
    if (this.leaf.updateHeader) this.leaf.updateHeader();
    if (this.titleEl) this.titleEl.setText(this.getDisplayText());
  }
  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass('nd-root', 'nd-pattern-host', 'ng-view', 'ng-goal-view');
    this.scroller = this.contentEl.createDiv('ng-scroll');
    this.mountPattern();
    this.registerEvent(this.app.workspace.on('neon-deck:core-ready', () => this.mountPattern()));
    this.registerEvent(this.app.workspace.on('neon-deck:core-unloaded', () => this.unmountPattern()));
    this.register(this.plugin.onGoals(() => this.update()));
    this.register(atMidnight(() => this.update()));
    this.reset();
  }
  async onClose() {
    this.unmountPattern();
    this.contentEl.empty();
    this.ui = null;
  }
  mountPattern() {
    this.unmountPattern();
    const api = deckApi(this.app);
    if (api && api.mountPattern) this.pattern = api.mountPattern(this.contentEl, this.scroller, '.ng-panel');
  }
  unmountPattern() {
    if (this.pattern) this.pattern.destroy();
    this.pattern = null;
  }
  goal() {
    return this.goalId ? this.plugin.goal(this.goalId) : null;
  }
  /** A different goal (or the first one): build from scratch, rows appear without the "new" animation. */
  reset() {
    if (!this.scroller) return;
    this.scroller.empty();
    this.ui = null;
    this.gone = null;
    this.first = true;
    this.update();
    this.first = false;
  }
  update() {
    if (!this.scroller) return;
    const g = this.goal();
    if (!g) return this.showGone();
    if (this.gone) {
      this.scroller.empty();
      this.gone = null;
      this.first = true;
    }
    if (!this.ui) this.ui = this.build();
    const u = this.ui;
    const today = dayKey();
    if (u.name.getText() !== g.text) {
      u.name.setText(g.text);
      this.retitle(); // follows a rename
    }
    this.contentEl.toggleClass('is-done', !!g.done);
    u.due.set(g, today);
    u.info.setText(g.done ? `finished ${moment(g.done).format('D MMM YYYY')}` : `started ${moment(g.created).format('D MMM YYYY')}`);
    u.bar.set(g);
    u.fin.setText(g.done ? 'Reopen' : 'Finished');
    u.fin.disabled = !g.done && !canFinish(g);
    const pr = goalProgress(g);
    u.fin.toggleClass('is-ready', !g.done && !!pr.total && pr.done === pr.total);
    u.fin.setAttr('aria-label', g.done ? 'Reopen the goal' : u.fin.disabled ? 'Finish all subgoals first' : 'Mark the goal as finished');
    u.subs.update(g);
    u.steps.update(g);
    const entries = g.log.slice().sort((a, b) => b.t - a.t).slice(0, GOAL_LOG_MAX);
    u.logEmpty.toggle(!entries.length);
    patchKeyed(u.logList, entries, (x) => `${x.t}|${x.kind}|${x.ref || ''}`, () => 'l', (x) => this.logRow(u.logList, x), this.first);
    const files = this.plugin.goalNotes(g);
    u.notes.badge.setText(files.length ? String(files.length) : '');
    u.notesHint.setText(files.length ? '' : `Tag a note with #goal/${g.slug} to link it here.`);
    u.notesHint.toggle(!files.length);
    patchKeyed(u.notesList, files.slice(0, GOAL_LOG_MAX), (f) => f.path, (f) => f.path, (f) => this.noteRow(u.notesList, f), this.first);
    const notes = files.map((f) => ({ path: f.path, name: f.basename, t: this.plugin.noteCreated(f) }));
    patchKeyed(u.tlList, goalTimeline(g, notes, today), (x) => `${x.t}|${x.kind}|${x.path || x.text}`, (x) => `${x.text}|${x.overdue ? 1 : 0}`, (x) => this.tlRow(u.tlList, x), this.first);
    this.first = false;
  }
  showGone() {
    if (this.gone) return;
    this.scroller.empty();
    this.ui = null;
    const inner = this.scroller.createDiv('ng-inner');
    this.gone = emptyState(inner, 'This goal was deleted.');
    if (this.plugin.goalUndoRemove) button(this.gone, { icon: 'undo-2', text: 'Undo', cls: 'mod-cta', onClick: () => this.plugin.goalUndoRemove && this.plugin.goalUndoRemove() });
  }
  build() {
    const p = this.plugin;
    const root = this.scroller.createDiv('ng-inner');
    const head = root.createDiv('nd-hero ng-head ng-goal-head');
    const titles = head.createDiv('ng-goal-titles');
    const name = titles.createDiv('nd-hero-greet ng-goal-name');
    const meta = titles.createDiv('ng-meta');
    const due = goalDue(meta, (v) => this.goal() && p.setGoal(this.goal(), { due: v }));
    const info = meta.createSpan('ng-info');
    const tools = head.createDiv('ng-goal-tools');
    const bar = goalBar(tools);
    const fin = tools.createEl('button', { cls: 'ng-finish', attr: { type: 'button' } });
    fin.addEventListener('click', () => {
      const g = this.goal();
      if (!g) return;
      if (g.done) p.reopenGoal(g);
      else if (canFinish(g)) p.finishGoal(g);
    });
    const copy = tools.createEl('button', { cls: 'nd-icon-btn ng-copy-tag', attr: { type: 'button', 'aria-label': 'Copy tag: tag a note with it to link it to this goal' } });
    setIcon(copy, 'hash');
    copy.addEventListener('click', async () => {
      const g = this.goal();
      if (!g) return;
      await navigator.clipboard.writeText(`#goal/${g.slug}`);
      new Notice(`Copied #goal/${g.slug}`);
    });
    const more = tools.createEl('button', { cls: 'nd-icon-btn ng-more', attr: { type: 'button', 'aria-label': 'More' } });
    setIcon(more, 'more-horizontal');
    more.addEventListener('click', (e) => this.goal() && p.goalMenu(e, this.goal(), due.picker, { inTab: true }));

    const grid = root.createDiv('ng-goal-grid');
    const left = grid.createDiv('ng-goal-col');
    const right = grid.createDiv('ng-goal-col');
    const subs = this.items(left, 'subgoals', 'Subgoals', 'list-checks', 'count toward progress', 'Add a subgoal… (Enter)', 'No subgoals yet: split the goal into a few steps you can tick off');
    const steps = this.items(left, 'checklist', 'Checklist', 'list-todo', 'small steps · don’t count', 'Add a step… (Enter)', 'Nothing on the checklist');

    const log = widget(right, 'ng-panel ng-log-card', 'Log', 'scroll-text', 'newest first');
    const add = log.body.createDiv('nt-add ng-add ng-log-add');
    const input = add.createEl('input', { cls: 'nd-input', attr: { type: 'text', placeholder: 'What did you do? (Enter)', 'aria-label': 'New log entry' } });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      if (!input.value.trim()) return shake(add);
      const v = input.value;
      input.value = '';
      replay(add, 'is-sent');
      if (this.goal()) p.addGoalNote(this.goal(), v);
    });
    const logEmpty = emptyState(log.body, 'Ticked subgoals and your notes show up here');
    const logList = log.body.createDiv('ng-logs');
    const notes = widget(right, 'ng-panel ng-notes-card', 'Linked notes', 'link', 'notes tagged with this goal');
    const notesHint = notes.body.createDiv('ng-hint');
    const notesList = notes.body.createDiv('ng-linked');
    const tl = widget(root, 'ng-panel ng-timeline-card', 'Timeline', 'git-commit-vertical', 'oldest first');
    const tlList = tl.body.createDiv('ng-tl');
    return { name, due, info, bar, fin, subs, steps, logList, logEmpty, notes, notesHint, notesList, tlList };
  }
  /** Subgoals or checklist card; update(g) patches its rows in place. */
  items(parent, which, title, icon, sub, placeholder, emptyText) {
    const p = this.plugin;
    const card = widget(parent, `ng-panel ng-items-card is-${which}`, title, icon, sub);
    const empty = emptyState(card.body, emptyText);
    const list = card.body.createDiv('ng-items');
    const add = card.body.createDiv('nt-add ng-add');
    const input = add.createEl('input', { cls: 'nd-input', attr: { type: 'text', placeholder, 'aria-label': placeholder.replace(/….*/, '') } });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      if (!input.value.trim()) return shake(add);
      const v = input.value;
      input.value = '';
      replay(add, 'is-sent');
      if (this.goal()) p.addGoalItem(this.goal(), which, v);
    });
    return {
      update: (g) => {
        const items = g[which];
        empty.toggle(!items.length);
        card.badge.setText(items.length ? `${items.filter((x) => x.done).length}/${items.length}` : '');
        const rows = patchKeyed(list, items, (x) => x.id, () => 'i', (x) => this.item(list, which, x.id), this.first);
        rows.forEach((r, i) => r._set(items[i]));
      },
    };
  }
  item(list, which, id) {
    const p = this.plugin;
    const cur = () => {
      const g = this.goal();
      const it = g && g[which].find((x) => x.id === id);
      return it ? [g, it] : [];
    };
    const r = list.createDiv('ng-item');
    const box = r.createEl('button', { cls: 'ng-tick', attr: { type: 'button', role: 'checkbox' } });
    setIcon(box, 'check');
    const txt = r.createDiv('ng-item-text');
    const when = r.createSpan('ng-item-when');
    const edit = r.createEl('button', { cls: 'nd-icon-btn ng-item-btn', attr: { type: 'button', 'aria-label': 'Edit' } });
    setIcon(edit, 'pencil');
    const del = r.createEl('button', { cls: 'nd-icon-btn ng-item-btn', attr: { type: 'button', 'aria-label': 'Delete' } });
    setIcon(del, 'x');
    box.addEventListener('click', () => {
      const [g, it] = cur();
      if (!it) return;
      r.toggleClass('is-done', !it.done); // at once; the save follows
      p.toggleGoalItem(g, which, id);
    });
    del.addEventListener('click', () => {
      const [g] = cur();
      if (g) p.removeGoalItem(g, which, id);
    });
    const startEdit = () => {
      const [, it] = cur();
      if (!it || r.querySelector('.ng-edit')) return;
      const inp = createEl('input', { cls: 'nd-input ng-edit', attr: { type: 'text', 'aria-label': 'Edit text' } });
      inp.value = it.text;
      txt.replaceWith(inp);
      inp.focus();
      inp.select();
      const done = (save) => {
        if (!inp.isConnected) return;
        const v = inp.value.trim();
        inp.replaceWith(txt);
        const [g, now] = cur();
        if (save && now && v && v !== now.text) {
          txt.setText(v);
          p.editGoalItem(g, which, id, v);
        }
      };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) done(true);
        else if (e.key === 'Escape') (e.stopPropagation(), done(false));
      });
      inp.addEventListener('blur', () => done(true));
    };
    edit.addEventListener('click', startEdit);
    txt.addEventListener('dblclick', startEdit);
    r._set = (it) => {
      r.toggleClass('is-done', !!it.done);
      box.setAttr('aria-checked', String(!!it.done));
      box.setAttr('aria-label', it.done ? `Untick ${it.text}` : `Tick ${it.text}`);
      if (txt.isConnected) txt.setText(it.text);
      when.setText(it.done ? moment(it.done).format('D MMM') : '');
    };
    return r;
  }
  /** A linked note: click opens it (Ctrl/Cmd = new tab), hover shows Obsidian's page preview. */
  noteRow(list, f) {
    const r = list.createEl('a', { cls: 'ng-note-link', href: f.path, attr: { 'data-href': f.path } });
    const ic = r.createSpan('ng-log-icon');
    setIcon(ic, 'file-text');
    r.createSpan({ cls: 'ng-log-text', text: f.basename });
    r.createSpan({ cls: 'ng-log-d', text: moment(f.stat.mtime).format('D MMM') });
    r.addEventListener('click', (e) => (e.preventDefault(), openFile(this.app, f, e)));
    r.addEventListener('auxclick', (e) => e.button === 1 && (e.preventDefault(), openFile(this.app, f, e)));
    r.addEventListener('mouseover', (e) => this.app.workspace.trigger('hover-link', { event: e, source: 'preview', hoverParent: this, targetEl: r, linktext: f.path, sourcePath: '' }));
    return r;
  }
  tlRow(list, x) {
    const r = list.createDiv(`ng-tl-row is-${x.kind}${x.overdue ? ' is-overdue' : ''}`);
    r.createSpan('ng-tl-dot');
    r.createSpan({ cls: 'ng-tl-d', text: moment(x.t).format('D MMM YYYY') });
    const label = { start: 'Started', sub: 'Subgoal', check: 'Step', note: 'Note', finish: '', reopen: '', link: 'Note linked', due: x.overdue ? 'Overdue' : 'Due' }[x.kind];
    const txt = r.createSpan({ cls: 'ng-tl-text' });
    if (label && x.kind !== 'start' && x.kind !== 'due') txt.createSpan({ cls: 'ng-tl-kind', text: label });
    txt.appendText(x.kind === 'due' ? label : x.text);
    if (x.path) {
      r.addClass('is-clickable');
      r.addEventListener('click', (e) => {
        const f = this.app.vault.getAbstractFileByPath(x.path);
        if (f instanceof TFile) openFile(this.app, f, e);
      });
    }
    return r;
  }
  logRow(list, x) {
    const r = list.createDiv(`ng-log is-${x.kind}`);
    const ic = r.createSpan('ng-log-icon');
    setIcon(ic, GOAL_LOG_ICON[x.kind] || 'dot');
    r.createSpan({ cls: 'ng-log-text', text: (GOAL_LOG_TEXT[x.kind] || GOAL_LOG_TEXT.note)(x) });
    r.createSpan({ cls: 'ng-log-d', text: moment(x.t).format('D MMM') });
    return r;
  }
}
