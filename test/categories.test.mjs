// Custom time categories (2.5.0 item 8): one live list, cleaned, shared by every module.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.mjs';

const names = ['setCats', 'cleanCats', 'catIdFor', 'CATS', 'TIME_CATS', 'CAT_LABEL', 'CAT_SHORT', 'noteCategory', 'catColor', 'defaultCat', 'CAT_MAX'];
const ids = (C) => [...C.CATS];

test('built-ins by default; setCats changes the shared lists in place', () => {
  const C = load('neon-time', names);
  const live = C.CATS;
  assert.deepEqual(ids(C), ['projects', 'school', 'admin', 'operations']);
  C.setCats([{ id: 'school', label: 'Uni' }, { id: 'freelance', label: 'Freelance', color: '#ff8c42' }]);
  assert.equal(C.CATS, live); // same array: every module sees it
  assert.deepEqual(ids(C), ['school', 'freelance']);
  assert.deepEqual([...C.TIME_CATS], ['school', 'freelance', 'other']);
  assert.equal(C.CAT_LABEL.school, 'Uni');
  assert.equal(C.CAT_LABEL.projects, undefined); // deleted: its entries show as Other
  assert.equal(C.CAT_LABEL.other, 'Other');
  assert.equal(C.defaultCat(), 'school'); // operations is gone
  assert.equal(C.catColor('freelance'), 'var(--nd-cat-freelance, var(--nd-cat-other))');
  assert.equal(C.catColor('projects'), 'var(--nd-cat-other)');
  C.setCats(null);
  assert.deepEqual(ids(C), ['projects', 'school', 'admin', 'operations']);
  assert.equal(C.CAT_SHORT.projects, 'Proj');
  assert.equal(C.defaultCat(), 'operations');
});

test('cleanCats drops bad, reserved and repeated ids, keeps at most 12, never empty', () => {
  const C = load('neon-time', names);
  const out = C.cleanCats([
    { id: 'Work', label: 'Work' }, // lower-cased
    { id: 'work', label: 'dupe' },
    { id: 'title', label: 'Reserved' },
    { id: '1abc', label: 'Starts with a digit' },
    { id: 'ok', label: '  ', color: 'red' }, // empty label -> id; colour must be hex
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), [{ id: 'work', label: 'Work', color: '' }, { id: 'ok', label: 'ok', color: '' }]);
  assert.equal(C.cleanCats(Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, label: `C${i}` }))).length, C.CAT_MAX);
  assert.equal(C.cleanCats([]).length, 4); // nothing valid -> the built-ins
  assert.equal(C.cleanCats('junk').length, 4);
});

test('catIdFor: from the label, unique, never reserved', () => {
  const C = load('neon-time', names);
  assert.equal(C.catIdFor('Side Projects!', new Set()), 'side-projects');
  assert.equal(C.catIdFor('Schüler Hilfe', new Set()), 'schuler-hilfe');
  assert.equal(C.catIdFor('Title', new Set()), 'title-2');
  assert.equal(C.catIdFor('work', new Set(['work'])), 'work-2');
  assert.equal(C.catIdFor('2026', new Set()), 'cat');
});

test('noteCategory finds a custom id as a property and as a tag', () => {
  const C = load('neon-time', names);
  C.setCats([{ id: 'freelance', label: 'Freelance' }, { id: 'admin', label: 'Admin' }]);
  assert.equal(C.noteCategory({ frontmatter: { freelance: true } }), 'freelance');
  assert.equal(C.noteCategory({ frontmatter: {}, tags: [{ tag: '#freelance' }] }), 'freelance');
  assert.equal(C.noteCategory({ frontmatter: { projects: true } }), null); // deleted category no longer counts
  assert.equal(C.noteCategory({ frontmatter: { category: 'Admin' } }), 'admin');
});
