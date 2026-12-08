// Card history kept for moved cards; short time bits before midnight are not lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.mjs';

const R = load('neon-research', ['keepCardHistory', 'pruneCardHistory']);
const T = load('neon-time', ['NeonTime']);

test('a card moved to another note takes its history; old gone entries are pruned', () => {
  const h = { 'A.md|What is X?': { ivl: 4, due: 9 }, 'A.md|Keep': { ivl: 1, due: 1 } };
  R.keepCardHistory(h, ['A.md|What is X?'], [], 100);
  assert.equal(h['A.md|What is X?'].gone, 100);
  R.keepCardHistory(h, [], ['B.md|What is X?'], 200);
  assert.deepEqual(h['B.md|What is X?'], { ivl: 4, due: 9 });
  assert.equal(h['A.md|What is X?'], undefined);
  R.keepCardHistory(h, ['A.md|Keep'], [], 1);
  assert.equal(R.pruneCardHistory(h, 31 * 864e5), true);
  assert.deepEqual(Object.keys(h), ['B.md|What is X?']);
});

test('a short bit before midnight is saved on its own day when work goes on after midnight', () => {
  const days = {};
  const t = Object.create(T.NeonTime.prototype);
  Object.assign(t, {
    settings: { idleMin: 5 },
    pending: new Map(),
    day: (k) => (days[k] ||= { entries: [] }),
    changed() {},
    emit() {},
    addDone() {},
  });
  const s = { path: 'n.md', cat: 'work', name: 'n' };
  t.pending.set('n.md', { key: 'yesterday', start: 0, end: 30000, ms: 30000, cat: 'work' });
  t.savePiece(s, 60000, 90000); // a new day's piece (stub moment: every new piece is "2026-01-01")
  assert.ok(days.yesterday?.entries.some((e) => e.ms === 30000), 'old day keeps its 30 s');
  assert.equal(t.pending.get('n.md').ms, 30000);
});
