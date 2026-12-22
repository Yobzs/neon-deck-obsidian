/** "IT-1 Printer" with id IT-1 -> "Printer"; "IT-12 …" keeps its name. The file name holds the id as safeName() wrote it. */
function titleWithoutId(title, id) {
  for (const k of id ? [id, safeName(id)] : [])
    if (k && title.startsWith(k) && !/^[\p{L}\p{N}]/u.test(title.slice(k.length))) return title.slice(k.length).replace(/^[\s·:\-–—]+/, '') || title;
  return title;
}
Object.assign(NeonTickets.prototype, {
  /* collecting ------------------------------------------------------------- */
  collectTickets() {
    if (this.cache && this.cache.day === dayKey(Date.now())) return this.cache.list;
    const out = [];
    const today = moment().startOf('day');
    const deck = neonPlugin(this.app, 'neon-deck');
    for (const f of this.app.vault.getMarkdownFiles()) {
      const cache = this.app.metadataCache.getFileCache(f);
      if (!isTicketCache(cache)) continue;
      if (deck && deck.isExcluded && deck.isExcluded(f)) continue;
      out.push(this.toTicket(f, cache, today));
    }
    out.sort(ticketSort);
    if (this.cache) this.emitSoon(); // a new day: every "today" and "overdue" on screen moves on
    this.cache = { day: dayKey(Date.now()), list: out, paths: new Set(out.map((t) => t.file.path)) };
    return out;
  },
  toTicket(f, cache, today) {
    const fm = (cache && cache.frontmatter) || {};
    const created = parseDay(fm.created) || moment(f.stat.ctime);
    const due = parseDay(fm.due);
    const remindRaw = fm.remind != null ? String(fm.remind) : '';
    const t = {
      file: f,
      title: String(fm.title || f.basename),
      id: fm.ticket != null && fm.ticket !== '' ? String(fm.ticket) : fm.id != null ? String(fm.id) : '',
      status: normTicketStatus(fm.status),
      priority: normTicketPrio(fm.priority),
      category: noteCategory(cache) || defaultCat(),
      created,
      due,
      remind: parseDay(remindRaw),
      remindHasTime: /\d{1,2}:\d{2}/.test(remindRaw),
      completed: parseDay(fm.completed),
      waitingOn: fm.waiting_on ? String(fm.waiting_on) : '',
      followUp: parseDay(fm.follow_up),
      waitingSince: parseDay(fm.waiting_since),
      jira: fm.jira ? String(fm.jira) : '',
      daysLeft: due ? daysFromToday(due) : null,
      age: Math.max(0, today.diff(created.clone().startOf('day'), 'days')),
      progress: 0,
      // anything done yet: a status past Open, or a ticked step (issue 59)
      started: normTicketStatus(fm.status) !== 'open' || ((cache && cache.listItems) || []).some((li) => li.task && li.task !== ' '),
    };
    t.title = titleWithoutId(t.title, t.id);
    if (due) {
      const span = due.clone().endOf('day').diff(created, 'minutes');
      t.progress = span > 0 ? clamp(moment().diff(created, 'minutes') / span, 0, 1) : 1;
    }
    const followDue = t.status === 'waiting' && t.followUp && !t.followUp.isAfter(today, 'day');
    t.bucket = t.status === 'done' ? 'done' : followDue ? 'followup' : !due ? 'nodate' : t.daysLeft < 0 ? 'overdue' : t.daysLeft === 0 ? 'today' : t.daysLeft <= 7 ? 'week' : 'later';
    return t;
  },
  activeTickets() {
    return this.collectTickets().filter((t) => t.status !== 'done');
  },
  ticketFor(file) {
    if (!file) return null;
    const cache = this.app.metadataCache.getFileCache(file);
    return isTicketCache(cache) ? this.toTicket(file, cache, moment().startOf('day')) : null;
  },
  doneIn(m) {
    return this.collectTickets().filter((t) => t.status === 'done' && t.completed && t.completed.isSame(m, 'month')).length;
  },
  renderCounter(el, all) {
    el.empty();
    const now = moment();
    const last = now.clone().subtract(1, 'month');
    const done = (m) => all.filter((t) => t.status === 'done' && t.completed && t.completed.isSame(m, 'month')).length;
    el.createSpan({ cls: 'tk-counter-n', text: String(done(now)) });
    el.createSpan({ cls: 'tk-counter-l', text: `done in ${now.format('MMMM')} · ${done(last)} in ${last.format('MMMM')}` });
  },

});
