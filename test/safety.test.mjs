// Nothing the user wrote or saved may get lost: tables, emphasis, template copy, settings copy, Core folder rename.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { load } from './load.mjs';

const W = load('neon-write', ['toggleMergeCell', 'toggleMark', 'toggleWrap']);

/** A small editor over plain text, enough for the format helpers. */
export function fakeEditor(text, from, to) {
  const ed = {
    lines: text.split('\n'),
    getLine: (i) => ed.lines[i],
    getCursor: (w) => (w === 'from' ? from : to),
    replaceRange(s, a, b) {
      const off = (p) => ed.lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.ch;
      const t = ed.lines.join('\n');
      ed.lines = (t.slice(0, off(a)) + s + t.slice(off(b))).split('\n');
    },
    setSelection: (a, b) => (ed.sel = [a, b]),
  };
  return ed;
}

test('merging a table cell works in a row with an emoji', () => {
  assert.equal(W.toggleMergeCell('| 😀 | b | c |', 8), '| 😀 | < | c |');
  assert.equal(W.toggleMergeCell('| x | b \\| y | c |', 6), '| x | < | c |');
});

test('Italic and Bold over several lines keep the bold parts whole, and toggle back', () => {
  const all = (t) => [{ line: 0, ch: 0 }, { line: 1, ch: t.split('\n')[1].length }];
  const t = '**a**\nmore **b**';
  const ed = fakeEditor(t, ...all(t));
  W.toggleWrap(ed, '*');
  assert.equal(ed.lines.join('\n'), '***a**\nmore **b***');
  const back = fakeEditor(ed.lines.join('\n'), ...ed.sel);
  W.toggleWrap(back, '*');
  assert.equal(back.lines.join('\n'), t);
  const bold = fakeEditor(t, ...all(t));
  W.toggleWrap(bold, '**');
  assert.equal(bold.lines.join('\n'), '**a\nmore b**');
  const mark = fakeEditor('one\ntwo', ...all('one\ntwo'));
  W.toggleWrap(mark, '==');
  assert.equal(mark.lines.join('\n'), '==one\ntwo==');
});

test('the kept copy of ticket templates is only emptied after a delete in Obsidian', async () => {
  const { NeonTickets } = load('neon-tickets', ['NeonTickets']);
  const wrote = [];
  const p = Object.assign(Object.create(NeonTickets.prototype), {
    templates: [],
    app: { vault: { configDir: '.o', adapter: { exists: async () => true, write: async (_f, t) => wrote.push(t) } } },
  });
  await p.keepTemplates();
  assert.equal(wrote.length, 0);
  p.tplDeleted = true;
  await p.keepTemplates();
  assert.deepEqual(wrote, ['[]']);
});

test('a damaged data.json is restored from its copy and never overwrites it', async () => {
  const notices = [];
  class Stub {}
  const obsidian = new Proxy({ normalizePath: (x) => x, Notice: class { constructor(t) { notices.push(t); } } }, { get: (t, k) => (k in t ? t[k] : Stub) });
  const src = ['src/shared/shared.js', 'src/kernel/mother.js'].map((f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');
  const { NeonMother } = vm.runInNewContext(`${src}\n;({ NeonMother })`, { require: () => obsidian, module: {}, console, window: {}, document: {} });
  const run = async (files) => {
    const adapter = {
      exists: async (f) => f in files || f === 'dir' || f === '.o/neon-deck-data',
      read: async (f) => files[f],
      write: async (f, t) => void (files[f] = t),
      remove: async (f) => void delete files[f],
      mkdir: async () => {},
    };
    const m = Object.assign(Object.create(NeonMother.prototype), { app: { vault: { configDir: '.o', adapter } } });
    await m.adoptData('neon-tasks', 'dir');
    return files;
  };
  const keep = '.o/neon-deck-data/neon-tasks.json';
  const f = await run({ 'dir/data.json': '{"goals":[{"te', [keep]: '{"goals":[1]}' });
  assert.equal(f['dir/data.json'], '{"goals":[1]}');
  assert.equal(f[keep], '{"goals":[1]}');
  assert.equal(f['dir/data.damaged.json'], '{"goals":[{"te');
  assert.equal(notices.length, 1);
  const ok = await run({ 'dir/data.json': '{"a":2}', [keep]: '{"a":1}' });
  assert.equal(ok[keep], '{"a":2}');
});

test('a renamed Core folder keeps its layout instead of nesting', () => {
  const { corePath } = load('neon-deck', ['corePath']);
  assert.equal(corePath('Core/Reviews', 'Core', 'Hub'), 'Hub/Reviews');
  assert.equal(corePath('Reviews', '', 'Core'), 'Core/Reviews');
  assert.equal(corePath('Corelli/x', 'Core', 'Hub'), 'Hub/Corelli/x');
});
