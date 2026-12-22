/* ---- steps of a ticket: add, tick, edit, move, remove ---- */
/** Lines of a note from its body's first line on: { lines, offset }; step.line counts from offset. */
function bodyLines(text) {
  const fm = text.slice(0, text.length - stripFrontmatter(text).length);
  return { lines: text.split('\n'), offset: fm.split('\n').length - 1 };
}
const tickLine = (l) => l.replace('[ ]', '[x]').replace(/\s*$/, '') + ` ✅ ${STAMP()}`;
const untickLine = (l) => l.replace(/\[[^ ]\]/, '[ ]').replace(/\s*✅\s*\d{4}-\d{2}-\d{2}(\s+\d{1,2}:\d{2})?\s*$/u, '');
/** Note text with step number `from` moved to position `to` (0-based, counted without the moved step). Lines
 *  written under a step (sub-points, notes) move with it. Same text when the steps are no longer the ones shown. */
function moveStepText(text, shown, from, to) {
  const { lines, offset } = bodyLines(text);
  const steps = parseTicketBody(stripFrontmatter(text)).steps;
  if (from === to || !steps[from] || steps.length !== shown.length || steps.some((s, i) => s.text !== shown[i].text)) return text;
  const at = steps.map((s) => s.line + offset);
  const sec = findSection(lines, 'steps');
  let end = sec[1];
  while (end > at[at.length - 1] + 1 && !lines[end - 1].trim()) end--;
  const blocks = at.map((a, i) => lines.slice(a, i + 1 < at.length ? at[i + 1] : end));
  blocks.splice(to, 0, blocks.splice(from, 1)[0]);
  lines.splice(at[0], end - at[0], ...blocks.flat());
  return lines.join('\n');
}

Object.assign(NeonTickets.prototype, {
  /** How many steps of a ticket are still open (read from the note). */
  async openSteps(t) {
    return parseTicketBody(stripFrontmatter(await this.app.vault.cachedRead(t.file))).steps.filter((s) => !s.done).length;
  },
  /** Tell the other modules (Time's done list) and views what happened to a ticket. */
  ticketChanged(t, change) {
    this.app.workspace.trigger('neon:ticket-changed', { file: t.file, id: t.id, title: t.title, change });
  },
  /** Tick every open step in one write, with one log line. */
  async completeAllSteps(t) {
    let n = 0;
    await runSafe(
      () =>
        writeNote(this.app, t.file, (d) => {
          const open = parseTicketBody(stripFrontmatter(d)).steps.filter((s) => !s.done);
          n = open.length;
          if (!n) return d;
          const { lines, offset } = bodyLines(d);
          for (const s of open) lines[s.line + offset] = tickLine(lines[s.line + offset]);
          return addToSection(lines.join('\n'), 'log', `- ${STAMP()} — All steps done (${n})`);
        }),
      'Could not save the steps',
    );
    if (n) this.ticketChanged(t, `All steps done (${n})`);
  },
  /** Add a step. No log line (only checking a step is logged). writeNote queues per note, so fast Enters never clash. */
  addStep(t, text) {
    return runSafe(() => writeNote(this.app, t.file, (d) => addToSection(d, 'steps', `- [ ] ${text}`)), 'Could not add the step');
  },
  /**
   * Tick or untick a step: one write flips the box and (for a finished step) adds the log line.
   * step.done flips at once, so the row can update before the write and a quick second click toggles back.
   */
  async toggleStep(t, step) {
    const wasDone = step.done;
    step.done = !wasDone;
    let ok = null; // null: the write itself failed (runSafe told the user)
    await runSafe(async () => {
      let hit = false;
      await writeNote(this.app, t.file, (d) => {
        const { lines, offset } = bodyLines(d);
        const i = step.line + offset;
        if (lines[i] === undefined || !lines[i].includes(step.text)) return d;
        hit = true;
        lines[i] = wasDone ? untickLine(lines[i]) : tickLine(lines[i]);
        const out = lines.join('\n');
        // only finished steps go in the log; reopening one stays quiet
        return wasDone ? out : addToSection(out, 'log', `- ${STAMP()} — Step done: ${step.text}`);
      });
      ok = hit;
    }, 'Could not save the step');
    if (!ok) step.done = wasDone;
    if (ok === false) new Notice('That step changed in the meantime — refreshed');
    if (ok && !wasDone) this.ticketChanged(t, `Step done: ${step.text}`);
  },
  /** Change a step's line, or delete it and its completion log when fn returns null. */
  async changeStepLine(t, step, fn) {
    let ok = false;
    await writeNote(this.app, t.file, (d) => {
      const { lines, offset } = bodyLines(d);
      const i = step.line + offset;
      const l = lines[i];
      if (l === undefined || !l.includes(step.text)) return d;
      ok = true;
      const nl = fn(l);
      if (nl === null) {
        lines.splice(i, 1);
        const log = lines.findIndex((x) => {
          const m = x.match(/^\s*[-*+]\s+\d{4}-\d{2}-\d{2} \d{1,2}:\d{2} — Step done: (.*)$/);
          return m && m[1] === step.text;
        });
        if (log !== -1) lines.splice(log, 1);
      } else lines[i] = nl;
      return lines.join('\n');
    });
    if (!ok) new Notice('That step changed in the meantime — refreshed');
    return ok;
  },
  async editStep(t, step, text) {
    return this.changeStepLine(t, step, (l) => {
      const m = l.match(/^(\s*[-*+]\s+\[.\]\s*)(.*?)(\s*✅\s*\d{4}-\d{2}-\d{2}(?:\s+\d{1,2}:\d{2})?\s*)?$/u);
      return m ? m[1] + text + (m[3] || '') : l;
    });
  },
  async removeStep(t, step) {
    return this.changeStepLine(t, step, () => null);
  },
  /** Move a step up or down (issue 98). shown = the steps as drawn; from / to are positions in it. */
  async moveStep(t, shown, from, to) {
    let ok = false;
    await writeNote(this.app, t.file, (d) => {
      const out = moveStepText(d, shown, from, to);
      ok = out !== d;
      return out;
    });
    if (!ok && from !== to) new Notice('The steps changed in the meantime — refreshed');
  },
});
