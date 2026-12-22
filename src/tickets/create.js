/* ---- creating a ticket note ---- */
Object.assign(NeonTickets.prototype, {
  async createTicket({ title, id, description, priority, category, due, remind, steps, jira }, onMade = () => {}) {
    const q = (v) => JSON.stringify(String(v || ''));
    const yaml = [
      '---',
      'type: ticket',
      ...(id ? [`ticket: ${q(id)}`] : []),
      ...(safeName(title) !== title ? [`title: ${q(title)}`] : []), // the file name can't hold every character
      'status: open',
      `priority: ${priority || 'normal'}`,
      'tags:',
      '  - ticket',
      `${CATS.includes(category) ? category : defaultCat()}: true`,
      `created: ${dayKey()}`,
      ...(due ? [`due: ${due}`] : []),
      ...(remind ? [`remind: ${remind}`] : []),
      ...(jira ? [`jira: ${q(jira)}`] : []),
      '---',
      '',
    ].join('\n');
    const body = [
      `# ${id ? id + ' · ' : ''}${title}`,
      '',
      '## Description',
      sectionText(description),
      '',
      '## Next steps',
      ...(steps && steps.length ? steps.map((s) => `- [ ] ${s}`) : []),
      '',
      '## Log',
      `- ${STAMP()} — Ticket opened`,
      '',
    ].join('\n');
    const f = await createUnique(this.app, this.ticketRoot(), `${id ? id + ' ' : ''}${title}`, yaml + body);
    this.ticketChanged({ file: f, id, title }, 'Ticket opened');
    onMade();
    await this.showTicket(f);
    new Notice(`🎫 Ticket created${due ? ` · due ${moment(due).format('ddd D MMM')}` : ''}`);
  },

});
