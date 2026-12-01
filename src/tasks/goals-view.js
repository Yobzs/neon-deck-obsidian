/* ---- Goals tab: goals with subgoals, a progress bar and a Finished button (2.5.0) ---- */
/** Open a hidden <input type=date>'s native picker. */
function openPicker(picker) {
  try {
    picker.showPicker();
  } catch (err) {
    picker.focus();
    picker.click();
  }
}
/** Thin progress bar + "3/5" label; set(g) moves the fill with a transform (no redraw). */
function goalBar(parent) {
  const el = parent.createDiv('ng-progress');
  const bar = el.createDiv({ cls: 'ng-bar', attr: { role: 'progressbar', 'aria-valuemin': '0' } });
  const fill = bar.createDiv('ng-fill');
  const label = el.createDiv('ng-progress-label');
  return {
    el,
    set(g) {
      const { done, total } = goalProgress(g);
      fill.style.transform = `scaleX(${total ? done / total : 0})`;
      bar.setAttr('aria-valuemax', String(total));
      bar.setAttr('aria-valuenow', String(done));
      bar.setAttr('aria-label', total ? `${done} of ${total} subgoals done` : 'No subgoals yet');
      label.setText(total ? `${done}/${total}` : 'Add subgoals');
      el.toggleClass('is-empty', !total);
      el.toggleClass('is-full', !!total && done === total);
    },
  };
}
/** Due date as a small button that opens the native date picker. */
function goalDue(parent, onPick) {
  const btn = parent.createEl('button', { cls: 'ng-due', attr: { type: 'button' } });
  const picker = parent.createEl('input', { cls: 'ng-date', attr: { type: 'date', tabindex: '-1', 'aria-hidden': 'true' } });
  picker.addEventListener('change', () => onPick(picker.value || ''));
  picker.addEventListener('click', (e) => e.stopPropagation());
  btn.addEventListener('click', (e) => (e.stopPropagation(), openPicker(picker)));
  return {
    picker,
    set(g, today) {
      picker.value = g.due || '';
      btn.toggle(!!g.due && !g.done);
      btn.toggleClass('is-overdue', !!g.due && g.due < today);
      btn.setText(g.due ? `due ${moment(g.due).format('D MMM')}` : '');
      btn.setAttr('aria-label', 'Change due date');
    },
  };
}
/** Run fn at the next midnight (and every one after); returns a stop function. */
function atMidnight(fn) {
  let tm = 0;
  const next = () => (tm = window.setTimeout(() => (fn(), next()), moment().endOf('day').diff(moment()) + 1000));
  next();
  return () => window.clearTimeout(tm);
}

Object.assign(NeonTasks.prototype, {
  openGoals() {
    return activateView(this.app, VIEW_GOALS, 'tab');
  },
  /** The goal's own tab; Ctrl/Cmd or middle click = new tab (like tickets). */
  async openGoal(id, e) {
    const ws = this.app.workspace;
    const leaf = e && (e.ctrlKey || e.metaKey || e.button === 1) ? ws.getLeaf('tab') : reusableLeaf(this.app);
    await leaf.setViewState({ type: VIEW_GOAL, state: { id }, active: true });
    await ws.revealLeaf(leaf);
  },
  /** ⋯ menu for a goal, shared by the Goals list and the goal tab. */
  goalMenu(e, g, picker, { inTab } = {}) {
    const m = new Menu();
    if (!inTab) m.addItem((i) => i.setTitle('Open').setIcon('target').onClick(() => this.openGoal(g.id)));
    m.addItem((i) => i.setTitle('Rename…').setIcon('pencil').onClick(() => new PromptModal(this.app, { title: 'Rename goal', value: g.text, cta: 'Save', onSubmit: (v) => v && v.trim() && this.setGoal(g, { text: v.trim() }) }).open()));
    if (!g.done) {
      m.addItem((i) => i.setTitle(g.due ? 'Change due date…' : 'Set due date…').setIcon('calendar').onClick(() => openPicker(picker)));
      if (g.due) m.addItem((i) => i.setTitle('Clear due date').setIcon('calendar-x').onClick(() => this.setGoal(g, { due: '' })));
    } else m.addItem((i) => i.setTitle('Reopen').setIcon('rotate-ccw').onClick(() => this.reopenGoal(g)));
    m.addSeparator();
    m.addItem((i) => i.setTitle('Delete').setIcon('trash-2').setWarning(true).onClick(() => this.removeGoal(g)));
    m.showAtMouseEvent(e);
  },
});

class GoalsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.navigation = true;
    this.plugin = plugin;
  }
  getViewType() {
    return VIEW_GOALS;
  }
  getDisplayText() {
    return 'Goals';
  }
  getIcon() {
    return 'target';
  }
  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass('nd-root', 'nd-pattern-host', 'ng-view');
    this.scroller = this.contentEl.createDiv('ng-scroll');
    this.build();
    this.mountPattern();
    this.registerEvent(this.app.workspace.on('neon-deck:core-ready', () => this.mountPattern()));
    this.registerEvent(this.app.workspace.on('neon-deck:core-unloaded', () => this.unmountPattern()));
    this.register(this.plugin.onGoals(() => this.update()));
    this.register(atMidnight(() => this.update())); // date line, overdue and "due soon" move on
    this.first = true;
    this.update();
    this.first = false;
  }
  async onClose() {
    this.unmountPattern();
    this.contentEl.empty();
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
  /** The fixed parts, built once; update() only fills them in, so typing in the add box is never lost. */
  build() {
    const root = this.scroller.createDiv('ng-inner');
    const head = root.createDiv('nd-hero ng-head');
    head.createDiv({ cls: 'nd-hero-greet', text: 'Goals' });
    this.dateEl = head.createDiv('nd-hero-date');
    const stats = head.createDiv('ng-stats');
    const stat = (l, accent) => {
      const t = stats.createDiv('nd-tile ng-stat' + (accent ? ' is-accent' : ''));
      const v = t.createDiv({ cls: 'nd-tile-value', text: '0' });
      t.createDiv({ cls: 'nd-tile-label', text: l });
      return v;
    };
    this.stats = { open: stat('open goals', true), week: stat('subgoals this week'), soon: stat('due soon'), done: stat('done') };

    const card = widget(root, 'ng-panel', 'Active', 'target', 'split a goal into subgoals; finish it when all are done');
    this.activeCard = card;
    this.empty = emptyState(card.body, 'No goals yet: add one below ✦');
    this.activeList = card.body.createDiv('ng-list');
    const add = card.body.createDiv('nt-add ng-add');
    const input = add.createEl('input', { cls: 'nd-input', attr: { type: 'text', placeholder: 'Add a goal… (Enter)', 'aria-label': 'New goal' } });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      if (!input.value.trim()) return shake(add);
      const v = input.value;
      input.value = '';
      replay(add, 'is-sent');
      this.plugin.addGoal(v);
    });
    this.doneCard = widget(root, 'ng-panel ng-done', 'Done', 'check-circle-2', 'finished');
    this.doneSub = this.doneCard.head.querySelector('.nd-card-sub');
    this.doneList = this.doneCard.body.createDiv('ng-list');
  }
  update() {
    if (!this.activeList) return;
    const today = dayKey();
    const goals = this.plugin.settings.goals;
    const active = goals.filter((g) => !g.done);
    const done = goals.filter((g) => g.done).sort((a, b) => b.done - a.done);
    this.dateEl.setText(moment().format('dddd D MMM'));
    const weekStart = moment().startOf('isoWeek').valueOf();
    const soon = moment().add(7, 'days').format('YYYY-MM-DD');
    this.stats.open.setText(String(active.length));
    this.stats.week.setText(String(goals.reduce((n, g) => n + g.subgoals.filter((x) => x.done && x.done >= weekStart).length, 0)));
    this.stats.soon.setText(String(active.filter((g) => g.due && g.due <= soon).length));
    this.stats.done.setText(String(done.length));
    this.activeCard.badge.setText(active.length ? String(active.length) : '');
    this.empty.toggle(!active.length);
    const key = (g) => g.id;
    const sig = (g) => (g.done ? 'done' : 'open'); // the row's shape; everything else is set in place below
    for (const [list, items] of [[this.activeList, active], [this.doneList, done]]) {
      const rows = patchKeyed(list, items, key, sig, (g) => this.row(list, g.id), this.first);
      rows.forEach((r, i) => r._set(items[i], today));
    }
    this.doneCard.w.toggle(!!done.length);
    this.doneSub.setText(`${done.length} finished`);
  }
  /** One goal row. Handlers look the goal up by id, so Undo and deletes never act on a stale object. */
  row(list, id) {
    const p = this.plugin;
    const r = list.createDiv({ cls: 'ng-row', attr: { tabindex: '0', role: 'link' } });
    const main = r.createDiv('ng-main');
    const name = main.createDiv('ng-name');
    const meta = main.createDiv('ng-meta');
    const due = goalDue(meta, (v) => p.goal(id) && p.setGoal(p.goal(id), { due: v }));
    const info = meta.createSpan('ng-info');
    const bar = goalBar(r);
    const fin = r.createEl('button', { cls: 'ng-finish', text: 'Finished', attr: { type: 'button' } });
    fin.addEventListener('click', (e) => {
      e.stopPropagation();
      const g = p.goal(id);
      if (g && canFinish(g)) p.finishGoal(g);
    });
    const more = r.createEl('button', { cls: 'nd-icon-btn ng-more', attr: { type: 'button', 'aria-label': 'More' } });
    setIcon(more, 'more-horizontal');
    const menu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const g = p.goal(id);
      if (g) p.goalMenu(e, g, due.picker);
    };
    more.addEventListener('click', menu);
    r.addEventListener('contextmenu', menu);
    r.addEventListener('click', (e) => p.openGoal(id, e));
    r.addEventListener('auxclick', (e) => e.button === 1 && p.openGoal(id, e));
    r.addEventListener('keydown', (e) => e.key === 'Enter' && e.target === r && p.openGoal(id, e));
    r._set = (g, today) => {
      r.toggleClass('is-done', !!g.done);
      name.setText(g.text);
      r.setAttr('aria-label', `Open goal ${g.text}`);
      due.set(g, today);
      const { done, total } = goalProgress(g);
      const nn = p.goalNotes(g).length;
      const bits = [];
      if (g.done) bits.push(`done ${moment(g.done).format('D MMM YYYY')}`, total ? `${done}/${total} subgoals` : '');
      else if (g.checklist.length) bits.push(`${g.checklist.filter((x) => x.done).length}/${g.checklist.length} steps`);
      if (nn) bits.push(`${nn} note${nn === 1 ? '' : 's'}`);
      info.setText(bits.filter(Boolean).join(' · '));
      bar.el.toggle(!g.done);
      bar.set(g);
      fin.toggle(!g.done);
      fin.disabled = !canFinish(g);
      fin.toggleClass('is-ready', !!total && done === total);
      fin.setAttr('aria-label', fin.disabled ? 'Finish all subgoals first' : 'Mark the goal as finished');
    };
    return r;
  }
}
