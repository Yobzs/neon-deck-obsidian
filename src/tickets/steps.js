/* ---- steps of a ticket: add, tick, edit, remove ---- */
Object.assign(NeonTickets.prototype, {
  /** How many steps of a ticket are still open (read from the note). */
  async openSteps(t) {
    return parseTicketBody(stripFrontmatter(await this.app.vault.cachedRead(t.file))).steps.filter((s) => !s.done).length;
  },
  /** Tick every open step in one queued write, with one log line. */
  completeAllSteps(t) {
    if (!this.writeQ) this.writeQ = new Map();
    const key = t.file.path;
    const next = (this.writeQ.get(key) || Promise.resolve())
      .then(() =>
        writeNote(this.app, t.file, (d) => {
          const open = parseTicketBody(stripFrontmatter(d)).steps.filter((s) => !s.done);
          if (!open.length) return d;
          const lines = d.split('\n');
          const offset = d.slice(0, d.length - stripFrontmatter(d).length).split('\n').length - 1;
          for (const s of open) lines[s.line + offset] = lines[s.line + offset].replace('[ ]', '[x]').replace(/\s*$/, '') + ` ✅ ${STAMP()}`;
          return addToSection(lines.join('\n'), 'log', `- ${STAMP()} — All steps done (${open.length})`);
        }),
      )
      .catch((e) => {
        console.error('Neon Tickets: could not complete the steps', e);
        new Notice('Could not save the steps');
      });
    this.writeQ.set(key, next);
    next.then(() => this.writeQ.get(key) === next && this.writeQ.delete(key));
    return next;
  },
  /** Add a step. No log line (only checking a step is logged). Writes per ticket are queued so fast Enters never clash. */
  addStep(t, text) {
    if (!this.writeQ) this.writeQ = new Map();
    const key = t.file.path;
    const next = (this.writeQ.get(key) || Promise.resolve())
      .then(() => writeNote(this.app, t.file, (d) => addToSection(d, 'steps', `- [ ] ${text}`)))
      .catch((e) => console.error('Neon Tickets: could not add step', e));
    this.writeQ.set(key, next);
    next.then(() => this.writeQ.get(key) === next && this.writeQ.delete(key));
    return next;
  },
  /**
   * Tick or untick a step: one queued write flips the box and (for a finished step) adds the log line.
   * step.done flips at once, so the row can update before the write and a quick second click toggles back.
   */
  toggleStep(t, step) {
    const wasDone = step.done;
    step.done = !wasDone;
    if (!this.writeQ) this.writeQ = new Map();
    const key = t.file.path;
    let ok = false;
    const next = (this.writeQ.get(key) || Promise.resolve())
      .then(() =>
        writeNote(this.app, t.file, (d) => {
          const lines = d.split('\n');
          const fmLen = d.length - stripFrontmatter(d).length;
          const offset = d.slice(0, fmLen).split('\n').length - 1;
          const i = step.line + offset;
          const l = lines[i];
          if (l === undefined || !l.includes(step.text)) return d;
          ok = true;
          if (wasDone) lines[i] = l.replace(/\[[^ ]\]/, '[ ]').replace(/\s*✅\s*\d{4}-\d{2}-\d{2}(\s+\d{1,2}:\d{2})?\s*$/u, '');
          else lines[i] = l.replace('[ ]', '[x]').replace(/\s*$/, '') + ` ✅ ${STAMP()}`;
          const out = lines.join('\n');
          // only finished steps go in the log; reopening one stays quiet
          return wasDone ? out : addToSection(out, 'log', `- ${STAMP()} — Step done: ${step.text}`);
        }),
      )
      .then(() => {
        if (!ok) {
          step.done = wasDone;
          new Notice('That step changed in the meantime — refreshed');
        } else if (!wasDone) this.app.workspace.trigger('neon:ticket-changed', { file: t.file, id: t.id, title: t.title, change: `Step done: ${step.text}` });
      })
      .catch((e) => {
        step.done = wasDone;
        console.error('Neon Tickets: could not change step', e);
        new Notice('Could not save the step');
      });
    this.writeQ.set(key, next);
    next.then(() => this.writeQ.get(key) === next && this.writeQ.delete(key));
    return next;
  },
  /** Change a step's line, or delete it and its completion log when fn returns null. */
  async changeStepLine(t, step, fn) {
    let ok = false;
    await writeNote(this.app, t.file, (d) => {
      const lines = d.split('\n');
      const fmLen = d.length - stripFrontmatter(d).length;
      const offset = d.slice(0, fmLen).split('\n').length - 1;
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
});
