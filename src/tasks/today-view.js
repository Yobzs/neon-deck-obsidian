/* ---- Today tab (2.5.0 item 6): today's tasks, plus everything left open from earlier days in red ---- */
const VIEW_TODAY = 'neon-today';

Object.assign(NeonTasks.prototype, {
  openToday(e) {
    if (e && (e.ctrlKey || e.metaKey)) return this.app.workspace.getLeaf('tab').setViewState({ type: VIEW_TODAY, active: true });
    return activateView(this.app, VIEW_TODAY, 'tab');
  },
});

class TodayView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.navigation = true;
    this.plugin = plugin;
  }
  getViewType() {
    return VIEW_TODAY;
  }
  getDisplayText() {
    return 'Today';
  }
  getIcon() {
    return 'sun';
  }
  async onOpen() {
    const p = this.plugin;
    this.contentEl.empty();
    this.contentEl.addClass('nd-root', 'nd-pattern-host', 'ng-view', 'nt-today-view');
    this.scroller = this.contentEl.createDiv('ng-scroll');
    const root = this.scroller.createDiv('ng-inner');
    const head = root.createDiv('nd-hero ng-head');
    head.createDiv({ cls: 'nd-hero-greet', text: 'Today' });
    this.dateEl = head.createDiv('nd-hero-date');
    const stats = head.createDiv('ng-stats nt-today-stats');
    const stat = (l, cls) => {
      const t = stats.createDiv('nd-tile ng-stat ' + (cls || ''));
      const v = t.createDiv({ cls: 'nd-tile-value', text: '0' });
      t.createDiv({ cls: 'nd-tile-label', text: l });
      return v;
    };
    this.stats = { open: stat('open today', 'is-accent'), old: stat('from earlier', 'is-warn'), done: stat('done today') };
    const card = widget(root, 'ng-panel nt-today-card', 'Tasks', 'list-checks', 'today’s note · due today · quick · left over');
    this.card = card;
    button(card.actions, { icon: 'calendar-days', cls: 'nd-icon-btn', title: 'Open today’s note', onClick: async () => openFile(this.app, await ensureToday(this.app)) });
    this.list = card.body.createDiv('nt-list nt-today-list');
    const add = card.body.createDiv('nt-add');
    const input = add.createEl('input', { cls: 'nd-input', attr: { type: 'text', placeholder: 'Add a task… (Enter → Quick tasks)', 'aria-label': 'New task' } });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      if (!input.value.trim()) return shake(add);
      const v = input.value;
      input.value = '';
      replay(add, 'is-sent');
      p.addQuickTask(v);
    });
    this.mountPattern();
    this.registerEvent(this.app.workspace.on('neon-deck:core-ready', () => this.mountPattern()));
    this.registerEvent(this.app.workspace.on('neon-deck:core-unloaded', () => this.unmountPattern()));
    this.register(p.onChange(() => this.render()));
    this.register(atMidnight(() => p.emit()));
    this.first = true;
    await this.render();
  }
  async onClose() {
    this.unmountPattern();
    this.contentEl.empty();
    this.list = null;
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
  async render() {
    const p = this.plugin;
    const my = (this.token = (this.token || 0) + 1);
    const all = await p.collectTasks();
    const list = this.list;
    if (my !== this.token || !list || !list.isConnected || editingIn(list)) return;
    const todayKey = dayKey();
    const quick = p.quickPath();
    const have = new Set(all.filter((t) => t.quick).map((t) => t.raw));
    for (const x of (p.pendingQuick || []).filter((x) => !have.has(x.text))) {
      const file = this.app.vault.getAbstractFileByPath(quick) || { path: quick, basename: 'Quick tasks' };
      all.push({ file, line: -1, raw: x.text, ...taskGroup(x.text, null, todayKey), carried: null, carriedKey: null, display: taskDisplay(x.text), quick: true, pending: true });
    }
    const items = all.filter(forToday);
    // left over: open tasks from earlier daily notes (any age) and anything overdue, oldest first
    const old = items.filter((t) => t.carriedKey || t.group === 'overdue').sort((a, b) => (a.carriedKey || a.due || '').localeCompare(b.carriedKey || b.due || ''));
    const now = items.filter((t) => !old.includes(t));
    this.dateEl.setText(moment().format('dddd D MMM'));
    this.stats.open.setText(String(now.length));
    this.stats.old.setText(String(old.length));
    this.stats.done.setText(String(p.doneOn(moment())));
    this.card.badge.setText(items.length ? String(items.length) : '');

    const rows = [];
    const dup = new Map();
    const head = (key, text, cls) => {
      let el = [...list.children].find((x) => x.dataset.key === key && !x.hasClass('is-leaving'));
      if (!el) {
        el = list.createDiv({ cls: `nt-group ${cls}` });
        el.dataset.key = key;
      }
      el.setText(text);
      rows.push(el);
    };
    if (!items.length) {
      let e = [...list.children].find((x) => x.dataset.key === 'empty');
      if (!e) {
        e = emptyState(list, 'All clear ✦ nothing left for today');
        e.dataset.key = 'empty';
      }
      rows.push(e);
    }
    const oldRows = new Map([...list.children].filter((el) => el.dataset.key && !el.hasClass('is-leaving')).map((el) => [el.dataset.key, el]));
    const add = (t, i) => {
      const base = `${t.file.path}|${t.raw}`;
      const n = dup.get(base) || 0;
      dup.set(base, n + 1);
      const key = `${base}#${n}`;
      const sig = `${t.group}|${t.due}|${t.carriedKey || ''}|${t.display}|${t.pending ? 1 : 0}`;
      let row = oldRows.get(key);
      if (row && row.dataset.sig === sig) row._t = t;
      else {
        const fresh = p.taskRow(list, t, i);
        fresh.dataset.key = key;
        fresh.dataset.sig = sig;
        if (t.carriedKey || t.group === 'overdue') {
          fresh.addClass('is-left-over');
          const d = fresh.querySelector('.nt-due');
          if (d && t.carriedKey) d.setText(`from ${moment(t.carriedKey).format(moment(t.carriedKey).year() === moment().year() ? 'ddd D MMM' : 'D MMM YYYY')}`);
        }
        if (row) row.replaceWith(fresh);
        else if (!this.first) fresh.addClass('is-new');
        row = fresh;
      }
      rows.push(row);
    };
    let i = 0;
    if (old.length) head('g:old', `From earlier · ${old.length}`, 'is-overdue');
    for (const t of old) add(t, i++);
    if (now.length) head('g:now', `Today · ${now.length}`, 'is-today');
    for (const t of now) add(t, i++);
    patchList(list, rows);
    this.first = false;
  }
}
