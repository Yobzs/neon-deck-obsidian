// Goal helpers: pure functions used by the Goals tab, the goal tab, the migrations and the backup note.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.mjs';

const G = load('neon-tasks', ['fromProgress', 'goalLine', 'goalSlug', 'migrateGoal', 'goalProgress', 'canFinish']);
const plain = (o) => JSON.parse(JSON.stringify(o));

test('fromProgress keeps text, due and created; percent becomes a check-in', () => {
  const a = G.fromProgress({ id: 'x', text: 'Read', pct: 0, due: '2026-12-01', created: 5 }, '2026-11-24', 99);
  assert.deepEqual(plain(a), { id: 'x', text: 'Read', due: '2026-12-01', created: 5, done: null, log: [] });
  const b = G.fromProgress({ id: 'y', text: 'Run', pct: 40 }, '2026-11-24', 99);
  assert.equal(b.done, null);
  assert.equal(b.log[0].note, '40% (from Progress)');
  assert.equal(G.fromProgress({ id: 'z', text: 'Ship', pct: 100 }, '2026-11-24', 99).done, 99);
});

test('goalSlug: lower-case, dashes, umlauts kept, collisions numbered, empty → id', () => {
  const taken = new Set();
  assert.equal(G.goalSlug('Learn  German B2!', taken, 'i1'), 'learn-german-b2');
  assert.equal(G.goalSlug('Prüfung bestehen', taken, 'i2'), 'prüfung-bestehen');
  taken.add('run');
  assert.equal(G.goalSlug('Run', taken, 'i3'), 'run-2');
  taken.add('run-2');
  assert.equal(G.goalSlug('run', taken, 'i4'), 'run-3');
  assert.equal(G.goalSlug('🔥🔥', taken, 'abc'), 'abc');
});

test('migrateGoal: 2.4.0 goal gets lists, slug, touched; old check-ins become note lines', () => {
  const taken = new Set();
  const g = G.migrateGoal({ id: 'a', text: 'Ship it', due: '', created: 10, done: null, log: [{ d: '2026-11-20', note: 'did x' }, { d: '2026-11-21', note: '' }] }, taken);
  assert.deepEqual(plain(g.subgoals), []);
  assert.deepEqual(plain(g.checklist), []);
  assert.equal(g.slug, 'ship-it');
  assert.ok(taken.has('ship-it'));
  assert.equal(g.log[0].kind, 'note');
  assert.equal(g.log[0].d, '2026-11-20'); // kept for a downgrade to 2.4.0
  assert.ok(g.log[1].t > g.log[0].t);
  assert.equal(g.touched, g.log[1].t);
  // a second run changes nothing
  const before = JSON.stringify(g);
  G.migrateGoal(g, taken);
  assert.equal(JSON.stringify(g), before);
});

test('progress, Finished rule and backup line', () => {
  const g = G.migrateGoal({ id: 'b', text: 'B', due: '2026-12-01', created: 1, done: null, log: [] }, new Set());
  assert.ok(G.canFinish(g)); // no subgoals: can be finished directly
  g.subgoals.push({ id: '1', text: 'one', done: 5 }, { id: '2', text: 'two', done: null });
  g.checklist.push({ id: '3', text: 'step', done: null });
  assert.deepEqual(plain(G.goalProgress(g)), { done: 1, total: 2 }); // the checklist doesn't count
  assert.ok(!G.canFinish(g));
  assert.equal(G.goalLine(g), '- B · due 2026-12-01 · 1/2 subgoals');
  g.subgoals[1].done = 6;
  assert.ok(G.canFinish(g));
  g.done = 7;
  assert.ok(!G.canFinish(g));
  assert.equal(G.goalLine(g), '- B · due 2026-12-01 · 2/2 subgoals · done');
  assert.equal(G.goalLine({ text: 'A', due: '', subgoals: [], done: null }), '- A');
});

test('goalTimeline: oldest first, completions, notes, finish, due marker, cap', () => {
  const G2 = load('neon-tasks', ['goalTimeline', 'migrateGoal']);
  const g = G2.migrateGoal({ id: 'c', text: 'C', due: '2026-11-25', created: 100, done: null, log: [{ d: '2026-11-20', note: 'old check-in' }] }, new Set());
  g.subgoals.push({ id: 's1', text: 'one', done: Date.parse('2026-11-22T10:00:00') }, { id: 's2', text: 'two', done: null });
  g.checklist.push({ id: 'k1', text: 'step', done: Date.parse('2026-11-21T10:00:00') });
  g.log.push({ d: '2026-11-22', t: Date.parse('2026-11-22T10:00:00'), kind: 'sub', note: 'one', ref: 's1' }); // not shown twice
  const ev = G2.goalTimeline(g, [{ path: 'a.md', name: 'A', t: Date.parse('2026-11-23T09:00:00') }], '2026-11-30');
  assert.deepEqual([...ev.map((x) => x.kind)], ['start', 'note', 'check', 'sub', 'link', 'due']);
  assert.equal(ev.at(-1).overdue, true);
  g.done = Date.parse('2026-11-24T12:00:00'); // 2.4.0 goal done without a finish log line
  const ev2 = G2.goalTimeline(g, [], '2026-11-30');
  assert.ok(ev2.some((x) => x.kind === 'finish'));
  assert.equal(ev2.at(-1).overdue, false);
  assert.equal(G2.goalTimeline(g, Array.from({ length: 80 }, (_, i) => ({ path: `${i}`, name: `${i}`, t: 1000 + i })), '2026-11-30', 50).length, 50);
});

test('Today keeps a 30-day-old open daily task; the widget drops it after carryDays', () => {
  const H = load('neon-tasks', ['inCarryWindow', 'forToday', 'daysBetween']);
  const old = { carriedKey: '2026-10-31', group: 'today', quick: false };
  assert.equal(H.daysBetween('2026-10-31', '2026-11-30'), 30);
  assert.equal(H.forToday(old), true);
  assert.equal(H.inCarryWindow(old, '2026-11-30', 14), false);
  assert.equal(H.inCarryWindow({ ...old, carriedKey: '2026-11-20' }, '2026-11-30', 14), true);
  assert.equal(H.inCarryWindow({ carriedKey: null }, '2026-11-30', 0), true);
  assert.equal(H.forToday({ carriedKey: null, group: 'later', quick: false }), false); // tagged note, no date
  assert.equal(H.forToday({ carriedKey: null, group: 'later', quick: true }), true);
  assert.equal(H.forToday({ carriedKey: null, group: 'overdue', quick: false }), true);
});
