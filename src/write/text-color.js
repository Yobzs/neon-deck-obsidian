/* ---- coloured text (issue 97): plain HTML in the note, so it shows in Obsidian without this plugin too.
   Medium shades: each one reads on light and dark themes. ---- */
const TEXT_COLORS = [
  ['Red', '#dc384d'],
  ['Orange', '#bd5c1b'],
  ['Yellow', '#927410'],
  ['Green', '#2d874b'],
  ['Teal', '#228487'],
  ['Blue', '#2678d5'],
  ['Purple', '#945bd6'],
  ['Pink', '#d03898'],
  ['Grey', '#717885'],
];
const COLOR_SPAN = /<span style="color: ?#[0-9a-f]{6}">(.*?)<\/span>/gi;
/** One line with [s, e) in a colour (null = none). List marks, headings and quotes stay outside. Returns [line, start, end]. */
function colorLine(line, s, e, color) {
  s = Math.max(s, line.match(/^\s*(?:>\s?)*(?:#{1,6}\s+|[-*+]\s+(?:\[.\]\s+)?|\d+[.)]\s+)?/)[0].length);
  while (s < e && line[s] === ' ') s++;
  while (e > s && line[e - 1] === ' ') e--;
  if (s >= e) return [line, s, s];
  for (const m of line.matchAll(COLOR_SPAN)) {
    const a = m.index;
    const b = a + m[0].length;
    const whole = s <= a + m[0].indexOf('>') + 1 && e >= b - 7; // the coloured text is selected, with or without its tags
    if (s < b && e > a && (whole || !color || s < a || e > b)) (s = Math.min(s, a)), (e = Math.max(e, b));
  }
  const text = line.slice(s, e).replace(COLOR_SPAN, '$1');
  const open = color ? `<span style="color: ${color}">` : '';
  return [line.slice(0, s) + open + text + (color ? '</span>' : '') + line.slice(e), s + open.length, s + open.length + text.length];
}
/** Colour the selection, line by line (HTML in a line can't go on into the next one). */
function colorSelection(editor, color) {
  const from = editor.getCursor('from');
  const to = editor.getCursor('to');
  const out = [];
  let a = null;
  let b = null;
  for (let i = from.line; i <= to.line; i++) {
    const old = editor.getLine(i);
    const [line, s, e] = colorLine(old, i === from.line ? from.ch : 0, i === to.line ? to.ch : old.length, color);
    out.push(line);
    if (e > s) (a = a || { line: i, ch: s }), (b = { line: i, ch: e });
  }
  if (!a) return;
  editor.replaceRange(out.join('\n'), { line: from.line, ch: 0 }, { line: to.line, ch: editor.getLine(to.line).length });
  editor.setSelection(a, b);
}
/** The colours as a menu, at a place on screen. */
function colorMenu(editor, at, doc) {
  const menu = new Menu();
  for (const [name, color] of [...TEXT_COLORS, ['No colour', null]])
    menu.addItem((i) => {
      i.setTitle(name).setIcon(color ? 'circle' : 'eraser').onClick(() => (colorSelection(editor, color), editor.focus()));
      if (color && i.iconEl) i.iconEl.addClass('nw-color-dot'), i.iconEl.style.setProperty('--dot', color);
    });
  menu.showAtPosition(at, doc);
}
