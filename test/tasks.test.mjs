// Repeating tasks, quick capture lines, what a task shows, category and goal undo, dashboard layout, daily notes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.mjs';

/** The few moment calls these tests need, on UTC dates (the stub in load.mjs always gives one fixed day). */
class M {
  constructor(d) { this.d = d; }
  clone() { return new M(new Date(this.d)); }
  add(n, u) {
    const d = this.d;
    if (/day/.test(u)) d.setUTCDate(d.getUTCDate() + n);
    else if (/week/.test(u)) d.setUTCDate(d.getUTCDate() + 7 * n);
    else {
      const day = d.getUTCDate();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + n * (/year/.test(u) ? 12 : 1));
      d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
    }
    return this;
  }
  subtract(n, u) { return this.add(-n, u); }
  diff(o) { return Math.round((this.d - o.d) / 864e5); }
  day() { return this.d.getUTCDay(); }
  isValid() { return !Number.isNaN(+this.d); }
  startOf() { return this; }
  format() { return this.d.toISOString().slice(0, 10); }
}
const day = (s) => (s instanceof M ? s.clone() : new M(new Date((s || '2026-12-23') + 'T00:00:00Z')));

const K = load('neon-tasks', ['NeonTasks', 'nextRepeat', 'taskMetaless', 'taskLines', 'setCats', 'noteCategory', 'fmTags', 'fmTagsRaw'], { moment: day });

test('ticking a repeating task: the next one keeps its text and moves its dates', () => {
  const next = (l, today = '2026-12-23') => K.nextRepeat(l, day(today));
  assert.equal(next('Rent 🔁 every month 📅 2026-01-31'), 'Rent 🔁 every month 📅 2026-02-28');
  assert.equal(next('Bins ⏫ 🔁 every 2 weeks 🛫 2026-12-01 📅 2026-12-03'), 'Bins ⏫ 🔁 every 2 weeks 🛫 2026-12-15 📅 2026-12-17');
  assert.equal(next('Gym 🔁 every monday, thursday 📅 2026-12-21'), 'Gym 🔁 every monday, thursday 📅 2026-12-24');
  assert.equal(next('Mail 🔁 every weekday 📅 2026-12-25'), 'Mail 🔁 every weekday 📅 2026-12-28');
  assert.equal(next('Water 🔁 every 3 days when done 📅 2026-12-01'), 'Water 🔁 every 3 days when done 📅 2026-12-26');
  assert.equal(next('Read 🔁 every day'), 'Read 🔁 every day');
  assert.equal(next('Once 📅 2026-12-01'), '');
  assert.equal(next('Odd 🔁 every month on the last friday 📅 2026-12-01'), null);
});

test('completeTask writes the next repeat above the ticked line and refuses a rule it cannot read', async () => {
  const files = { 'a.md': '- [ ] Rent 🔁 every month 📅 2026-12-01\n- [ ] x\n' };
  const app = { workspace: { getLeavesOfType: () => [] }, vault: { process: async (f, fn) => (files[f.path] = fn(files[f.path])) } };
  const p = Object.assign(Object.create(K.NeonTasks.prototype), { app, settings: { stampDone: false }, logDone() {} });
  assert.equal(await p.completeTask({ file: { path: 'a.md' }, line: 0, raw: 'Rent 🔁 every month 📅 2026-12-01' }), true);
  assert.equal(files['a.md'], '- [ ] Rent 🔁 every month 📅 2027-01-01\n- [x] Rent 🔁 every month 📅 2026-12-01\n- [ ] x\n');
  const before = files['a.md'];
  assert.equal(await p.completeTask({ file: { path: 'a.md' }, line: 0, raw: 'Rent 🔁 every blue moon' }), false);
  assert.equal(files['a.md'], before);
});

test('task text: links and tags after a repeat rule stay, ids go', () => {
  assert.equal(K.taskMetaless('Pay rent 🔁 every month #bills [[Budget]] 📅 2026-12-01'), 'Pay rent #bills [[Budget]]');
  assert.equal(K.taskMetaless('Call ⏫ 📅 2026-12-01 ⛔ abc 🆔 x1'), 'Call');
});

test('several lines in quick capture are several tasks', () => {
  assert.deepEqual([...K.taskLines('one\n\n- two\n- [ ] three\r\n')], ['one', 'two', 'three']);
});

test('tasks are read again when the index moved on without a new file time', async () => {
  const li = (line) => ({ task: ' ', position: { start: { line } } });
  const f = { path: 'Core/Quick tasks.md', stat: { mtime: 1, size: 9 } };
  let cache = { listItems: [li(0), li(2)] };
  let text = '- [ ] a\nx\n- [ ] b';
  const p = Object.assign(Object.create(K.NeonTasks.prototype), {
    app: { vault: { getMarkdownFiles: () => [f], cachedRead: async () => text }, metadataCache: { getFileCache: () => cache } },
    settings: { quickTasksPath: 'Core/Quick tasks.md' },
  });
  assert.equal((await p.collectAll()).length, 2);
  text = 'x\n- [ ] b\n- [ ] c';
  cache = { listItems: [li(1), li(2)] };
  assert.deepEqual([...(await p.collectAll()).map((t) => t.raw)], ['b', 'c']);
});

test('an old ops note has no category once Operations is deleted; tags keep their case', () => {
  K.setCats([{ id: 'projects', label: 'Projects' }]);
  assert.equal(K.noteCategory({ frontmatter: { ops: true } }), null);
  K.setCats(null);
  assert.equal(K.noteCategory({ frontmatter: { ops: true } }), 'operations');
  assert.deepEqual([...K.fmTagsRaw({ tags: ['#Project/Alpha'] })], ['Project/Alpha']);
  assert.deepEqual([...K.fmTags({ tags: 'A, b' })], ['a', 'b']);
});

test('each deleted goal comes back with its own undo', async () => {
  const p = Object.assign(Object.create(K.NeonTasks.prototype), { settings: { goals: [{ id: 'a' }, { id: 'b' }] }, goalsChanged: async () => {}, goalUndo() {} });
  const [a, b] = p.settings.goals;
  await p.removeGoal(a);
  await p.removeGoal(b);
  await p.goalUndos.get('a')();
  assert.deepEqual(p.settings.goals.map((g) => g.id), ['a']);
});

test('dashboard: every mix of modules gives whole rectangles', () => {
  const { dashAreas } = load('neon-deck', ['dashAreas']);
  const opt = ['tasks', 'global', 'tickets', 'time', 'capture'];
  for (let bits = 0; bits < 32; bits++) {
    const present = new Set(['totals', 'pulse', 'recent', 'activity', ...opt.filter((_, i) => bits & (1 << i))]);
    const { areas, cols } = dashAreas(present);
    const rows = areas.slice(1, -1).split('" "').map((r) => r.split(' '));
    assert.ok(rows.every((r) => r.length === cols), areas);
    for (const n of present) {
      const at = rows.flatMap((r, y) => r.map((c, x) => [c, y, x])).filter(([c]) => c === n);
      const span = (k) => Math.max(...at.map((c) => c[k])) - Math.min(...at.map((c) => c[k])) + 1;
      assert.equal(at.length, span(1) * span(2), `${n} in ${areas}`);
    }
    assert.ok(!areas.includes('.'), `gap in ${areas}`);
  }
  assert.equal(dashAreas(new Set(['totals', 'pulse', 'recent', 'activity', ...opt])).areas, '"totals pulse pulse tickets" "totals tasks global tickets" "capture tasks global time" "recent activity activity time"');
});
