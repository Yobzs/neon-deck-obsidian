/* ---- markdown lines: code fences ---- */
/** Walks a note line by line: scan(line) is true for lines of a ``` / ~~~ block, its fences included. scan.open() tells
 *  whether a block is still open. A fence only closes with the same character, at least as long; "```js x```" is inline code. */
function fenceScan() {
  let mark = '';
  const scan = (line) => {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark) {
      if (m && m[1][0] === mark[0] && m[1].length >= mark.length && !m[2].trim()) mark = '';
      return true;
    }
    if (!m || (m[1][0] === '`' && m[2].includes('`'))) return false;
    mark = m[1];
    return true;
  };
  scan.open = () => !!mark;
  return scan;
}
/** Line numbers inside closed code blocks. One that is never closed doesn't count: it must not swallow the rest of a note. */
function fencedLines(lines) {
  const out = new Set();
  const scan = fenceScan();
  let block = [];
  lines.forEach((l, i) => {
    if (!scan(l)) return;
    block.push(i);
    if (!scan.open()) (block.forEach((k) => out.add(k)), (block = []));
  });
  return out;
}
