// Work report (de: Berichtsheft): plain statements per day, no hours.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.mjs';

const W = load('neon-deck', ['workReportText', 'wrClean', 'WR_STRINGS']);
const at = (d, h = 10) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00`).valueOf();
const range = { from: at('2026-11-23', 0), to: at('2026-11-29', 23) };

test('wrClean strips links, tags, emoji and Tasks dates', () => {
  assert.equal(W.wrClean('Fix [[Printer setup|printer]] in #office 🔥 ✅ 2026-11-24'), 'Fix printer in');
  assert.equal(W.wrClean('Read [docs](https://x.y/z) and [[Notes/Deep link#h]].'), 'Read docs and Deep link');
});

test('en: grouped by day, dedupe, (n×), tickets as statements, log beats note copy', () => {
  const items = [
    { t: at('2026-11-24', 9), kind: 'task', text: 'call supplier' },
    { t: at('2026-11-24', 11), kind: 'task', text: 'Call supplier' },
    { t: at('2026-11-24', 12), kind: 'task', text: 'Call supplier ✅ 2026-11-24', from: 'note' }, // same tick, found in the note
    { t: at('2026-11-24', 14), kind: 'ticket', text: 'Printer jam', status: 'done' },
    { t: at('2026-11-25', 9), kind: 'ticket', text: 'VPN access', status: 'waiting' },
    { t: at('2026-12-01', 9), kind: 'task', text: 'out of range' },
  ];
  assert.equal(
    W.workReportText(items, { ...range, lang: 'en' }),
    'Tuesday 24 November\n- Call supplier (2×)\n- Completed ticket Printer jam\n\nWednesday 25 November\n- Ticket VPN access waiting for reply',
  );
});

test('de output, empty period, unknown language → English, cap per day', () => {
  const items = [{ t: at('2026-11-24'), kind: 'ticket', text: 'Drucker', status: 'done' }];
  assert.equal(W.workReportText(items, { ...range, lang: 'de' }), 'Dienstag, 24. November\n- Ticket Drucker erledigt');
  assert.equal(W.workReportText([], { ...range, lang: 'de' }), W.WR_STRINGS.de.nothing);
  assert.equal(W.workReportText(items, { ...range, lang: 'xx' }), 'Tuesday 24 November\n- Completed ticket Drucker');
  const many = Array.from({ length: 11 }, (_, i) => ({ t: at('2026-11-24') + i, kind: 'task', text: `Task ${i}` }));
  const out = W.workReportText(many, { ...range, lang: 'en' }).split('\n');
  assert.equal(out.length, 1 + 8 + 1);
  assert.equal(out.at(-1), '- + 3 more');
});
