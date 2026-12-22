/* ---- Goals data (2.5.0): subgoals, checklist, log, tag slug. Pure helpers first, then NeonTasks methods. ---- */
const GOAL_LISTS = ['subgoals', 'checklist'];
const goalNewId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** The `<slug>` in a note's `#goal/<slug>` tag: lower-case letters/digits, spaces → '-'; a taken slug gets -2, -3… */
function goalSlug(text, taken, id) {
  const base =
    String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || String(id);
  let s = base;
  for (let n = 2; taken.has(s); n++) s = `${base}-${n}`;
  return s;
}
/** Bring a stored goal (2.4.0 or older) to the 2.5.0 shape in place. Old check-ins {d, note} become note log lines. */
function migrateGoal(g, taken) {
  for (const k of [...GOAL_LISTS, 'log']) if (!Array.isArray(g[k])) g[k] = [];
  for (const x of g.log) {
    if (!x.t) x.t = Date.parse(`${x.d}T12:00:00`) || g.created || 0;
    if (!x.kind) x.kind = 'note';
    if (x.note == null) x.note = '';
  }
  if (!g.slug) g.slug = goalSlug(g.text, taken, g.id);
  taken.add(g.slug);
  if (!g.touched) g.touched = Math.max(g.created || 0, ...g.log.map((x) => x.t));
  return g;
}
/** Subgoals done / all (the checklist doesn't count). */
function goalProgress(g) {
  return { done: g.subgoals.filter((x) => x.done).length, total: g.subgoals.length };
}
/** Finished is allowed when every subgoal is ticked (a goal without subgoals can always be finished). */
const canFinish = (g) => !g.done && g.subgoals.every((x) => x.done);
/** Markdown line for a goal, used in the backup note. */
function goalLine(g) {
  const { done, total } = goalProgress(g);
  return `- ${g.text}${g.due ? ' · due ' + g.due : ''}${total ? ` · ${done}/${total} subgoals` : ''}${g.done ? ' · done' : ''}`;
}

/**
 * A goal's history, oldest first: start, ticked subgoals/steps, log notes, finish/reopen, linked notes
 * (notes: [{ path, name, t }]) and the due date. Only the newest `max` events are kept.
 */
function goalTimeline(g, notes, today, max = 50) {
  const ev = [{ t: g.created, kind: 'start', text: 'Started' }];
  for (const x of g.subgoals) if (x.done) ev.push({ t: x.done, kind: 'sub', text: x.text });
  for (const x of g.checklist) if (x.done) ev.push({ t: x.done, kind: 'check', text: x.text });
  for (const x of g.log) if (x.kind === 'note' || x.kind === 'finish' || x.kind === 'reopen') ev.push({ t: x.t, kind: x.kind, text: x.kind === 'note' ? x.note || 'Checked in' : x.kind === 'finish' ? 'Finished' : 'Reopened' });
  if (g.done && !g.log.some((x) => x.kind === 'finish')) ev.push({ t: g.done, kind: 'finish', text: 'Finished' });
  for (const n of notes) ev.push({ t: n.t, kind: 'link', text: n.name, path: n.path });
  if (g.due) ev.push({ t: Date.parse(`${g.due}T23:59:00`), kind: 'due', text: 'Due', overdue: !g.done && g.due < today });
  ev.sort((a, b) => a.t - b.t);
  return ev.slice(-max);
}

Object.assign(NeonTasks.prototype, {
  goal(id) {
    return this.settings.goals.find((g) => g.id === id) || null;
  },
  onGoals(fn) {
    (this.goalListeners = this.goalListeners || new Set()).add(fn);
    return () => this.goalListeners.delete(fn);
  },
  /** Save after a goal change. Not emit(): that rescans every task note and redraws the dashboard ticker. */
  async goalsChanged(g) {
    if (g) g.touched = Date.now();
    this.goalNotify();
    await this.saveSettings();
    if (!this._backupSoon) this._backupSoon = debounce(() => this.writeBackup(), 15000, true);
    this._backupSoon();
  },
  /** Tell open goal views and the dashboard (Totals) that goals or their linked notes changed. */
  goalNotify() {
    for (const fn of this.goalListeners || []) {
      try {
        fn();
      } catch (e) {
        console.error('Neon Tasks: goal view update failed', e); // never stops a save
      }
    }
    this.app.workspace.trigger('neon:goals-changed');
  },
  /** Open goals worked on most lately (goal edits or a linked note's change), for the dashboard's Totals card. */
  recentGoals(n) {
    const today = dayKey();
    const seen = (g) => Math.max(g.touched || 0, ...this.goalNotes(g).map((f) => f.stat.mtime));
    return this.settings.goals
      .filter((g) => !g.done)
      .map((g) => [g, seen(g)])
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([g]) => ({ id: g.id, text: g.text, due: g.due, overdue: !!g.due && g.due < today, ...goalProgress(g), open: (e) => this.openGoal(g.id, e) }));
  },
  goalUndo(text, undo) {
    const n = new Notice(createFragment((f) => {
      f.appendText(text + ' · ');
      f.createEl('a', { text: 'Undo', href: '#' }).addEventListener('click', async (e) => {
        e.preventDefault();
        n.hide();
        await undo();
      });
    }), 6000);
  },
  goalLog(g, kind, note = '', ref) {
    const now = Date.now();
    g.log.push(ref ? { d: dayKey(now), t: now, kind, note, ref } : { d: dayKey(now), t: now, kind, note });
  },
  async addGoal(text) {
    text = String(text || '').trim();
    if (!text) return null;
    const id = goalNewId();
    const now = Date.now();
    const g = { id, text, due: '', created: now, done: null, slug: goalSlug(text, new Set(this.settings.goals.map((x) => x.slug)), id), touched: now, subgoals: [], checklist: [], log: [] };
    this.settings.goals.push(g);
    await this.goalsChanged(g);
    return g;
  },
  /** Rename or due date. The slug stays, so notes tagged before a rename stay linked. */
  async setGoal(g, patch) {
    Object.assign(g, patch);
    await this.goalsChanged(g);
  },
  async finishGoal(g) {
    if (!canFinish(g)) return;
    g.done = Date.now();
    this.goalLog(g, 'finish');
    await this.goalsChanged(g);
    this.goalUndo('✦ Goal finished', () => this.reopenGoal(g));
  },
  async reopenGoal(g) {
    if (!g.done) return;
    g.done = null;
    this.goalLog(g, 'reopen');
    await this.goalsChanged(g);
  },
  async removeGoal(g) {
    const list = this.settings.goals;
    const idx = list.indexOf(g);
    if (idx < 0) return;
    list.splice(idx, 1);
    // also offered by an open goal tab ("Goal deleted · Undo")
    const undos = (this.goalUndos = this.goalUndos || new Map()); // goal id -> undo: each tab brings back its own goal
    const undo = async () => {
      undos.delete(g.id);
      if (list.includes(g)) return;
      list.splice(Math.min(idx, list.length), 0, g);
      await this.goalsChanged();
    };
    undos.set(g.id, undo);
    await this.goalsChanged();
    this.goalUndo('Goal deleted', undo);
  },
  async addGoalNote(g, text) {
    text = String(text || '').trim();
    if (!text) return;
    this.goalLog(g, 'note', text);
    await this.goalsChanged(g);
  },
  /* subgoals and checklist: `which` is 'subgoals' or 'checklist' */
  async addGoalItem(g, which, text) {
    text = String(text || '').trim();
    if (!text) return null;
    const it = { id: goalNewId(), text, done: null };
    g[which].push(it);
    await this.goalsChanged(g);
    return it;
  },
  /** Tick logs a line; untick takes that line back out, so ticking back and forth doesn't fill the log. */
  async toggleGoalItem(g, which, id) {
    const it = g[which].find((x) => x.id === id);
    if (!it) return;
    const kind = which === 'subgoals' ? 'sub' : 'check';
    if (it.done) {
      it.done = null;
      const i = g.log.map((x) => x.ref).lastIndexOf(id);
      if (i >= 0) g.log.splice(i, 1);
    } else {
      it.done = Date.now();
      this.goalLog(g, kind, it.text, id);
    }
    await this.goalsChanged(g);
  },
  async editGoalItem(g, which, id, text) {
    const it = g[which].find((x) => x.id === id);
    text = String(text || '').trim();
    if (!it || !text || text === it.text) return;
    it.text = text;
    await this.goalsChanged(g);
  },
  async removeGoalItem(g, which, id) {
    const list = g[which];
    const idx = list.findIndex((x) => x.id === id);
    if (idx < 0) return;
    const [it] = list.splice(idx, 1);
    await this.goalsChanged(g);
    this.goalUndo(which === 'subgoals' ? 'Subgoal deleted' : 'Step deleted', async () => {
      list.splice(Math.min(idx, list.length), 0, it);
      await this.goalsChanged(g);
    });
  },
});
