// Write and Study helpers that change a note: line prefixes, callouts, code fences, locks, linking a mention.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.mjs';

const W = load('neon-write', ['setLinePrefix', 'makeCallout', 'inCodeBlock', 'lockedRanges', 'writeNote']);
const R = load('neon-research', ['NeonResearch', 'plainMask']);

const editor = (text, from, to = from) => {
  const ed = {
    lines: text.split('\n'),
    getLine: (i) => ed.lines[i],
    setLine: (i, t) => (ed.lines[i] = t),
    getCursor: (w) => (w === 'from' ? from : to),
    setCursor() {},
    replaceRange: (s, a, b) => ed.lines.splice(a.line, b.line - a.line + 1, ...s.split('\n')),
  };
  return ed;
};
const doc = (text) => {
  const lines = text.split('\n');
  const line = (n) => {
    const from = lines.slice(0, n - 1).reduce((s, l) => s + l.length + 1, 0);
    return { number: n, text: lines[n - 1], from, to: from + lines[n - 1].length };
  };
  return { lines: lines.length, line, toString: () => text };
};

test('a nested line keeps its indent when it becomes a list, not when it becomes a heading', () => {
  const ed = editor('- a\n\t- b', { line: 1, ch: 4 });
  W.setLinePrefix(ed, '- [ ] ');
  assert.equal(ed.lines[1], '\t- [ ] b');
  W.setLinePrefix(ed, '## ');
  assert.equal(ed.lines[1], '## b');
});

test('a callout does not take the line the selection only touches', () => {
  const ed = editor('one\ntwo\nthree', { line: 0, ch: 0 }, { line: 2, ch: 0 });
  W.makeCallout(ed);
  assert.equal(ed.lines.join('\n'), '> [!note]\n> one\n> two\nthree');
});

test('inline ```code``` on one line and ~~~ inside ``` do not flip the code block state', () => {
  const t = editor('```one line``` and [xxx]\n```\n~~~\n```\ntext', { line: 0, ch: 0 });
  assert.deepEqual([1, 2, 3, 4].map((i) => W.inCodeBlock(t, i)), [false, true, true, false]);
});

test('locks: callouts and math, but not the ones shown in a code block', () => {
  const text = '> [!info|locked] A\n> x\n\n```\n> [!info|locked] B\n```\n$$ % locked\na\n$$';
  const d = doc(text);
  assert.deepEqual([...W.lockedRanges(d)].map(([a, b]) => text.slice(a, b)), ['> [!info|locked] A\n> x', '$$ % locked\na\n$$']);
  assert.equal(W.lockedRanges(doc('> [!info] A')).length, 0);
});

test('writeNote keeps Windows line ends and only writes a change', async () => {
  let text = 'a\r\nb\r\n';
  const app = { workspace: { getLeavesOfType: () => [] }, vault: { process: async (_f, fn) => (text = fn(text)) } };
  await W.writeNote(app, { path: 'x.md' }, (t) => (assert.equal(t, 'a\nb\n'), t + 'c\n'));
  assert.equal(text, 'a\r\nb\r\nc\r\n');
});

test('linking a mention links the one shown', async () => {
  let text = 'Rust\n# Rust\nabout Rust and rust\n| Rust |';
  const app = {
    workspace: { getLeavesOfType: () => [] },
    vault: { process: async (_f, fn) => (text = fn(text)) },
    fileManager: { generateMarkdownLink: (t, _s, _h, as) => `[[${t.basename}${as ? '|' + as : ''}]]` },
  };
  const p = Object.assign(Object.create(R.NeonResearch.prototype), { app, updateLinkHint() {} });
  await p.linkMention({ path: 'n.md' }, { target: { basename: 'Rust' }, at: text.indexOf('rust') });
  assert.equal(text, 'Rust\n# Rust\nabout Rust and [[Rust|rust]]\n| Rust |');
});

test('a note full of open brackets is masked fast', () => {
  const t0 = performance.now();
  R.plainMask('[ab '.repeat(20000).replace(/(.{400})/g, '$1\n'));
  assert.ok(performance.now() - t0 < 1000);
});
