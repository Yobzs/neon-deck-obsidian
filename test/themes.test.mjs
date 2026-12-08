// Every theme has a label, an existing default pattern and a dark + light token block.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { load } from './load.mjs';

const D = load('neon-deck', ['THEMES', 'THEME_LABEL', 'THEME_PATTERN', 'PATTERNS']);
const css = fs.readFileSync(new URL('../src/deck/styles-tokens.css', import.meta.url), 'utf8');

test('themes: label, pattern, dark + light tokens', () => {
  for (const t of D.THEMES) {
    assert.ok(D.THEME_LABEL[t], `${t} label`);
    assert.ok(D.PATTERNS.includes(D.THEME_PATTERN[t]), `${t} pattern ${D.THEME_PATTERN[t]}`);
    for (const mode of ['dark', 'light']) {
      const m = css.match(new RegExp(`body\\.nd-theme-${t}(?:\\.theme-${mode})?\\s*\\{([^}]*)\\}`, 'g'));
      assert.ok(m, `${t} ${mode} block`);
    }
  }
});

test('the 2.5.0 themes define every token, incl. the 7 category colours and --nd-late', () => {
  const need = ['bg', 'bg2', 'surface', 'surface2', 'line', 'line-strong', 'text', 'muted', 'faint', 'accent', 'on-accent', 'go', 'on-go', 'link', 'info', 'warn', 'late', 'pattern',
    'cat-projects', 'cat-school', 'cat-admin', 'cat-operations', 'cat-other', 'cat-untracked', 'cat-break', 'cat-over'];
  for (const t of ['ultraviolet', 'retrofuture', 'hardgrid', 'sigil', 'gothic'])
    for (const mode of ['dark', 'light']) {
      const block = css.match(new RegExp(`body\\.nd-theme-${t}\\.theme-${mode}\\s*\\{([^}]*)\\}`))[1];
      for (const k of need) assert.match(block, new RegExp(`--nd-${k}:`), `${t} ${mode} --nd-${k}`);
    }
});

test('patterns: every one has a label and a shader; the dot-grid ones define field()', () => {
  const P = load('neon-deck', ['PATTERNS', 'PATTERN_LABEL', 'PAT_GLSL', 'patFrag']);
  for (const p of P.PATTERNS) {
    assert.ok(P.PATTERN_LABEL[p], `${p} label`);
    if (p === 'none') continue;
    const e = P.PAT_GLSL[p];
    assert.ok(e && e.glsl && e.a, `${p} shader`);
    if (e.dots) assert.match(e.glsl, /float field\(/, `${p} field()`);
    const src = P.patFrag(p);
    assert.match(src, /void main\(\)/);
    // noise helpers only where used (smaller shaders)
    assert.equal(/float vn\(/.test(src), /\b(vn|fbm)\(/.test(e.glsl), `${p} noise`);
  }
});

test('one pattern clock for every view: real speed with many views, no jump after a pause', () => {
  const { tickPatternClock, PAT_CLOCK, PAT_STILL_S } = load('neon-deck', ['tickPatternClock', 'PAT_CLOCK', 'PAT_STILL_S']);
  tickPatternClock(1000); // first tick only starts the clock
  assert.equal(PAT_CLOCK.secs, PAT_STILL_S);
  for (const now of [1016, 1016.5, 1032, 1032.4]) tickPatternClock(now); // two views drawing each frame
  assert.ok(Math.abs(PAT_CLOCK.secs - PAT_STILL_S - 0.0324) < 1e-9);
  const before = PAT_CLOCK.secs;
  tickPatternClock(60000); // nothing animated for a minute
  assert.equal(PAT_CLOCK.secs, before);
});
