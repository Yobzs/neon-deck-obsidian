Object.assign(NeonTickets.prototype, {
  /* writing ------------------------------------------------------------------ */
  async patch(t, patch) {
    await this.app.fileManager.processFrontMatter(t.file, (fm) => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === '') delete fm[k];
        else fm[k] = v;
      }
    });
  },
  async log(t, text) {
    await writeNote(this.app, t.file, (d) => addToSection(d, 'log', `- ${STAMP()} — ${text}`));
    this.ticketChanged(t, text);
  },
  /** Change a ticket's status. Done is refused (false) while steps are open. */
  async setStatus(t, status) {
    if (status === t.status && status !== 'waiting') return; // waiting again: change who or the follow-up date
    if (status === 'done') {
      const n = await this.openSteps(t);
      if (n) {
        new Notice(`${n} step${n > 1 ? 's' : ''} still open — finish ${n > 1 ? 'them' : 'it'} first`);
        return false;
      }
    }
    if (status === 'waiting') {
      return new WaitingModal(this, t, async ({ who, followUp }) => {
        const wait = { status: 'waiting', waiting_on: who || null, follow_up: followUp || null, waiting_since: t.waitingSince && t.status === 'waiting' ? t.waitingSince.format('YYYY-MM-DD') : dayKey() };
        if (t.status === 'done') wait.completed = null;
        await this.patch(t, wait);
        if (t.status !== 'waiting') this.logStatus(t, 'waiting');
        await this.log(t, `Waiting${who ? ' on ' + who : ''}${followUp ? ` · follow up ${moment(followUp).format('ddd D MMM')}` : ''}`);
      }).open();
    }
    const patch = { status, waiting_on: null, follow_up: null, waiting_since: null };
    if (status === 'done') patch.completed = dayKey();
    else if (t.status === 'done') patch.completed = null;
    await this.patch(t, patch);
    this.logStatus(t, status);
    await this.log(t, status === 'done' ? 'Done' : t.status === 'done' ? 'Reopened' : `Status: ${TICKET_STATUS_LABEL[t.status]} → ${TICKET_STATUS_LABEL[status]}`);
    if (status === 'done') {
      new Notice(`✓ ${t.id ? t.id + ' · ' : ''}${t.title} — done`);
      if (this.settings.autoFile) await this.moveDone(t.file, moment());
    } else if (t.status === 'done' && this.settings.autoFile) await this.moveBack(t.file);
    return true;
  },
  /** Remember a status change for the dashboard's Recently done log (only the statuses chosen in settings). */
  logStatus(t, status) {
    if (!this.settings.activityStatuses.includes(status)) return;
    const log = this.settings.statusLog;
    log.push({ t: Date.now(), id: t.id || '', title: t.title, status, path: t.file.path });
    if (log.length > 200) log.splice(0, log.length - 200);
    this.saveSettings();
    const api = deckApi(this.app);
    if (api && api.activityChanged) api.activityChanged();
  },
  async setPriority(t, p) {
    if (p === t.priority) return;
    await this.patch(t, { priority: p });
    await this.log(t, `Priority: ${t.priority} → ${p}`);
  },
  async postpone(t, days) {
    const today = moment().startOf('day');
    const base = t.due && !t.due.isBefore(today) ? t.due.clone() : today;
    await this.setDue(t, base.add(days, 'days').format('YYYY-MM-DD'));
  },
  async setDue(t, v) {
    await this.patch(t, { due: v || null });
    await this.log(t, v ? `Due moved${t.due ? ` from ${t.due.format('D MMM')}` : ''} to ${moment(v).format('ddd D MMM')}` : 'Due date cleared');
    if (v) new Notice(`${t.id || t.title} → due ${moment(v).format('ddd D MMM')}`);
  },
  async setRemind(t, v) {
    await this.patch(t, { remind: v || null });
    await this.log(t, v ? `Reminder set for ${moment(v, ['YYYY-MM-DD HH:mm', 'YYYY-MM-DD']).format('ddd D MMM HH:mm')}` : 'Reminder cleared');
    delete this.settings.notified[t.file.path];
    await this.saveSettings();
  },
  promptDate(t, key) {
    const cur = t[key];
    new DatePromptModal(this.app, {
      title: key === 'due' ? `Due date · ${t.id || t.title}` : `Remind me · ${t.id || t.title}`,
      time: key === 'remind',
      value: cur ? cur.format(key === 'remind' ? 'YYYY-MM-DDTHH:mm' : 'YYYY-MM-DD') : '',
      onSubmit: (v) => (key === 'due' ? this.setDue(t, v) : this.setRemind(t, v)),
    }).open();
  },
  async addDescription(t, text) {
    await writeNote(this.app, t.file, (d) => addToSection(d, 'description', sectionText(text)));
    await this.log(t, 'Description updated');
  },
  async logTime(t, { min, note }) {
    const start = moment().subtract(min, 'minutes');
    await writeNote(this.app, t.file, (d) => addToSection(d, 'time', `- ${start.format('YYYY-MM-DD HH:mm')} · ${min}m${note ? ' · ' + note : ''}`));
    await this.log(t, `Time logged: ${fmtMin(min)}${note ? ' — ' + note : ''}`);
    this.app.workspace.trigger('neon:time-entry', {
      start: start.valueOf(),
      min,
      cat: t.category,
      note: note ? `${t.id ? t.id + ' ' : ''}${note}` : `${t.id ? t.id + ' · ' : ''}${t.title}`,
      path: t.file.path,
      jira: t.jira,
      source: 'ticket',
    });
  },

});
