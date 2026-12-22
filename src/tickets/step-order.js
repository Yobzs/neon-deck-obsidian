/* ---- changing the order of ticket steps by hand (issue 98): drag a step, or Alt+Up / Alt+Down on it ---- */
/** rows: the step rows in order. move(from, to) saves the new place (`to` counted without the moved step). */
function stepOrder(rows, move) {
  let drag = -1;
  const clear = () => rows.forEach((r) => r.removeClass('is-drop-above', 'is-drop-below'));
  rows.forEach((row, i) => {
    row.setAttr('draggable', 'true');
    const below = (e) => {
      const r = row.getBoundingClientRect();
      return e.clientY > r.top + r.height / 2;
    };
    row.addEventListener('dragstart', (e) => {
      drag = i;
      row.addClass('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', row.querySelector('.tk-step-text').textContent);
    });
    row.addEventListener('dragend', () => {
      drag = -1;
      row.removeClass('is-dragging');
      clear();
    });
    row.addEventListener('dragover', (e) => {
      if (drag < 0) return;
      e.preventDefault();
      clear();
      if (drag !== i) row.addClass(below(e) ? 'is-drop-below' : 'is-drop-above');
    });
    row.addEventListener('drop', (e) => {
      if (drag < 0) return;
      e.preventDefault();
      e.stopPropagation();
      const from = drag;
      const at = i + (below(e) ? 1 : 0); // the gap it was dropped in
      const to = at > from ? at - 1 : at;
      if (to !== from) move(from, to);
    });
    row.addEventListener('keydown', (e) => {
      const d = e.altKey ? { ArrowUp: -1, ArrowDown: 1 }[e.key] : 0;
      if (!d || !rows[i + d]) return;
      e.preventDefault();
      e.stopPropagation();
      move(i, i + d);
    });
  });
}
