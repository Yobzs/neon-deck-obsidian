/* ---- German umlauts (issue 96): ae, oe, ue become ä, ö, ü when a word is finished (space or punctuation).
   A change is its own undo step: Ctrl+Z right after gives the word back as typed. ---- */
let cmHistory = null;
try {
  cmHistory = require('@codemirror/commands').isolateHistory; // provided by Obsidian at runtime
} catch (e) {
  console.error('Neon Write: umlauts have no undo step of their own', e);
}
const UMLAUT = { ae: 'ä', oe: 'ö', ue: 'ü', Ae: 'Ä', Oe: 'Ö', Ue: 'Ü', AE: 'Ä', OE: 'Ö', UE: 'Ü' };
/** Words (or parts of words) where the two letters are really two letters: German first, then English in German notes. */
const NO_UMLAUT = [
  /[tndxs]uell|duett|kongruen|statue|(l|fr)uen[ctz]|^(da|hin)?zu(erst|einander|er(kenn|teil)|eign)|zuende$|suez|poe[stmn]|soeben|koe(ff|xist|duk)|goethe|soest/i,
  /(mikro|micro|ele[kc]tro|[pf]h?oto|auto|video|radio|stereo|bio|geo|neo|hydro|info|euro|turbo)e/i,
  /(mich|r[au]ph|raf|isr|g)ael|aero|aeri[ao]|maestro|paella|c?aesar|daemon|aegis|aeon|anaesth|paedia|aesthetics?$|reggae/i,
  /[jn]oel|zoe|phoenix|coe|canoe|whoever|(^|[^r])oe(ing)$|^(does(nt)?|goes|shoes?|toes|foes|hoes|heroes|echoes|tomatoes|potatoes|vetoes|cargoes)$/i,
  /gue(ss|st|ri|rr)|(fu|du|cru)el(s|ed|ing|ty|ly)?$|gruesome|suede|tuesday|(s|m)a[mn]uel|venezuela|puerto|^blue(s|print|tooth|ray|screen)/i,
  /argue|rescue|issue|value|queue|league|vague|pursue|continue|tissue|virtue|rogue|tongue|plague|logue|venue|influe|fluent/i,
];
/** A finished word with its umlauts, or the same word when none belong in it. */
function umlautWord(w) {
  if (w.length < 4 || !/[aou]e/i.test(w) || !/^\p{L}+$/u.test(w) || /\p{Ll}\p{Lu}/u.test(w) || NO_UMLAUT.some((re) => re.test(w))) return w;
  return w.replace(/ae|oe|ue/gi, (m, at) => {
    const before = w.slice(0, at).toLowerCase();
    const after = w.slice(at + 2).toLowerCase();
    if (!UMLAUT[m] || (!after && !/^men$/.test(before))) return m; // no German word ends in ä, ö or ü but Menü
    if (m.toLowerCase() === 'ue') {
      if (/[aoq]$/.test(before) || (/e$/.test(before) && !(/ge$/.test(before) && after.startsWith('b')))) return m; // Bauer, neue, Quelle; but geübt
      if (/^[ds]$/.test(after) && !/^(s|men)$/.test(before)) return m; // valued, issues; but Süd, Menüs
    }
    return UMLAUT[m];
  });
}
/** The word that ends at `end` in a line, as { from, to, text }, or null where nothing may be changed: code, math, links, tags, addresses. */
function umlautAt(line, end) {
  const before = line.slice(0, end);
  const word = (before.match(/\p{L}+$/u) || [''])[0];
  const from = end - word.length;
  const token = before.slice(before.search(/\S+$/), from) + line.slice(end).match(/^\S*/)[0];
  const text = umlautWord(word);
  if (text === word || /[\\/@#=_<>|\d]|[.:]\p{L}/u.test(token) || /[.:]$/.test(before.slice(0, from))) return null;
  const count = (re) => (before.match(re) || []).length;
  if (count(/`/g) % 2 || count(/(?<!\\)\$/g) % 2 || before.lastIndexOf('[[') > before.lastIndexOf(']]') || before.lastIndexOf('](') > before.lastIndexOf(')') || before.lastIndexOf('<') > before.lastIndexOf('>')) return null;
  return { from, to: end, text };
}
/** Is this line (0-based) note text: not a property, not in a code or math block? */
function isProse(lines, at) {
  if (/^---\s*$/.test(lines[0]) && at <= lines.findIndex((l, i) => i > 0 && /^---\s*$/.test(l))) return false;
  const scan = fenceScan();
  for (let i = 0; i <= at; i++) if (scan(lines[i]) && i === at) return false;
  return !mathBlocks(lines).some(([a, b]) => at >= a && at <= b);
}

Object.assign(NeonWrite.prototype, {
  /** Watches typing; the change itself comes right after the keystroke, as a step of its own. */
  umlautExtension() {
    return cmView.EditorView.updateListener.of((u) => {
      if (!this.settings.umlauts || !u.docChanged || u.view.composing || !u.transactions.some((t) => t.isUserEvent('input') && !t.isUserEvent('input.paste') && !t.isUserEvent('input.umlaut'))) return;
      const head = u.state.selection.main.head;
      const line = u.state.doc.lineAt(head);
      // the word ends just before the typed character, or on the line above after Enter
      const typed = line.text.slice(0, head - line.from);
      const prev = !/\S/.test(typed.replace(/^\s*([-*+>]|\d+[.)])\s*(\[ \]\s*)?/, '')) && line.number > 1 && u.transactions.some((t) => t.newDoc.lines > t.startState.doc.lines);
      const l = prev ? u.state.doc.line(line.number - 1) : line;
      const end = prev ? l.text.length : typed.length - 1;
      if (!prev && !/[\s.,;:!?)"“”'’*-]$/.test(typed)) return;
      const hit = umlautAt(l.text, end);
      if (!hit || !isProse(u.state.doc.toString().split('\n'), l.number - 1)) return;
      const view = u.view;
      const doc = u.state.doc;
      window.setTimeout(() => {
        if (view.state.doc !== doc) return; // typed on already: leave it
        view.dispatch({ changes: { from: l.from + hit.from, to: l.from + hit.to, insert: hit.text }, userEvent: 'input.umlaut', annotations: cmHistory ? cmHistory.of('full') : [] });
      }, 0);
    });
  },
});
