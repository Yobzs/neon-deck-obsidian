Object.assign(NeonResearch.prototype, {
  /** Study notes get one accent cards button in the header toolbar, with the card count; it opens the cards menu (issue 56). */
  syncCardButton(view) {
    const file = view && view.file && this.inRoot(view.file) ? view.file : null;
    if (!file) return this.dropCardButtons(view);
    if (!view.nrCardBtn || !view.nrCardBtn.isConnected) {
      view.nrCardBtn = view.addAction('layers', 'Flashcards and exercises', (e) => this.cardMenu(view, e));
      view.nrCardBtn.addClass('nr-card-btn');
      view.nrCardBtn.createSpan('nr-card-btn-n');
    }
    const n = this.cardsIn(file).length;
    view.nrCardBtn.querySelector('.nr-card-btn-n').setText(n ? String(n) : '');
    view.nrCardBtn.setAttr('aria-label', `Flashcards and exercises · ${n} card${n === 1 ? '' : 's'} in this note`);
  },
  dropCardButtons(view) {
    if (view && view.nrCardBtn) (view.nrCardBtn.remove(), (view.nrCardBtn = null));
  },
  cardMenu(view, e) {
    const f = view.file;
    if (!f) return;
    const n = this.cardsIn(f).length;
    const m = new Menu();
    m.addItem((i) => i.setTitle('Add flashcard').setIcon('layers').onClick(() => new FlashcardModal(this, f, false).open()));
    m.addItem((i) => i.setTitle('Add exercise').setIcon('pencil-line').onClick(() => new FlashcardModal(this, f, true).open()));
    m.addSeparator();
    m.addItem((i) => i.setTitle(`Show cards (${n})`).setIcon('list').onClick(() => new FlashcardModal(this, f).open()));
    m.addItem((i) => i.setTitle('Quiz this note').setIcon('graduation-cap').setDisabled(!n).onClick(() => this.quizNote(f)));
    // Enter / Space on the button: no mouse position, so open under the button
    const b = view.nrCardBtn;
    if (b && (!e || e.detail === 0)) {
      const r = b.getBoundingClientRect();
      m.showAtPosition({ x: r.left, y: r.bottom });
    } else m.showAtMouseEvent(e);
  },
  quizNote(f) {
    new QuizModal(this, this.cardsIn(f), f.basename).open();
  },
  /** Add one card line to the note's hidden card block (through the editor when it's open: keeps undo). */
  async appendCard(file, line) {
    this.cardsWritten(file, await writeNote(this.app, file, (t) => addToCardBlock(t, line)));
  },
  /** Edit (line) or delete (null) one card of a note. */
  async setCard(card, line) {
    this.cardsWritten(card.file, await writeNote(this.app, card.file, (t) => setCardLine(t, card, line)));
  },
  async moveCardsOffPage(file) {
    this.cardsWritten(file, await writeNote(this.app, file, (t) => moveCardsToBlock(t, this.parseCards(file, t))));
  },
  /** Redraw from the text just written: an open note saves its editor ~2 s later, and only then would 'changed' fire (issue 86). */
  cardsWritten(file, text) {
    if (typeof text === 'string') this.noteText(file, text);
  },

  /* ---- quiz cards ---- */
  parseCards(f, text) {
    const out = [];
    const lines = text.split('\n');
    const start = text.slice(0, text.length - stripFrontmatter(text).length).split('\n').length - 1;
    let fence = null; // null, 'cards' (the hidden neon-cards block) or 'other' (code: no cards)
    for (let i = start; i < lines.length; i++) {
      const line = lines[i];
      if (/^\s*(```|~~~)/.test(line)) {
        fence = fence ? null : CARD_FENCE_RE.test(line) ? 'cards' : 'other';
        continue;
      }
      if (fence === 'other' || /^\s*%%/.test(line)) continue;
      // a "::" inside inline code doesn't make a card
      if (!/\s:::?\s/.test(line.replace(/`[^`]*`/g, (c) => ' '.repeat(c.length)))) continue;
      const m = line.match(CARD_RE);
      if (!m || /^#/.test(m[1])) continue;
      const q = m[1].trim();
      // the same question twice in a note: each keeps its own history
      const n = out.filter((c) => c.q === q).length;
      out.push({ file: f, q, a: m[3].trim(), type: m[2] === ':::', hidden: fence === 'cards', ln: i, raw: line, id: `${f.path}|${q}${n ? `#${n + 1}` : ''}` });
    }
    return out;
  },
  cardsIn(file) {
    const text = this.cardText.get(file.path);
    if (text == null) return [];
    const c = this.cardCache.get(file.path);
    if (c && c.text === text && c.file === file) return c.cards;
    const cards = this.parseCards(file, text);
    this.cardCache.set(file.path, { text, file, cards });
    return cards;
  },
  /** New text of a research note: keep quiz history when a question was edited; redraw only if the cards changed. */
  noteText(f, text) {
    const before = this.cardsIn(f).map((c) => c.id);
    this.cardText.set(f.path, text);
    const after = this.cardsIn(f).map((c) => c.id);
    if (before.join('\n') !== after.join('\n')) this.syncButtons(f);
    if (before.join('\n') === after.join('\n')) return this.listeners.forEach((fn) => fn(f)); // light update
    // edited questions: unchanged cards keep their history; changed ones are paired in order
    const h = this.settings.cards;
    const gone = before.filter((id) => !after.includes(id));
    const added = after.filter((id) => !before.includes(id));
    if (gone.length && gone.length === added.length) {
      const old = gone.map((id) => h[id]);
      gone.forEach((id) => delete h[id]);
      added.forEach((id, i) => old[i] && !h[id] && (h[id] = old[i]));
    } else keepCardHistory(h, gone, added, Date.now());
    if (gone.length || added.length) this.saveSoon();
    this.emitSoon();
  },
  cardsUnder(folder) {
    return this.notesUnder(folder).flatMap((f) => this.cardsIn(f));
  },
  async refreshCardText() {
    const notes = this.allNotes();
    const texts = await Promise.all(notes.map((f) => this.app.vault.cachedRead(f).catch(() => '')));
    notes.forEach((f, i) => this.cardText.set(f.path, texts[i]));
  },
  dueCards(cards) {
    const now = Date.now();
    return cards.filter((c) => {
      const s = this.settings.cards[c.id];
      return !s || s.due <= now;
    });
  },
  async quiz(folder, label, allCards = false) {
    // card text is kept current by the 'changed' event; no need to re-read every note here
    const cards = folder ? this.cardsUnder(folder) : [];
    new QuizModal(this, allCards ? cards : this.dueCards(cards), label).open();
  },
  async gradeCard(card, how) {
    const cur = this.settings.cards[card.id] || { ivl: 0 };
    let ivl = cur.ivl || 0;
    let due;
    if (how === 'again') {
      ivl = 0;
      due = Date.now() + 10 * 60000;
    } else if (how === 'hard') {
      ivl = Math.max(1, Math.round(ivl * 1.2));
      due = Date.now() + ivl * DAY;
    } else {
      ivl = ivl ? Math.round(ivl * 2.5) : 3;
      due = Date.now() + ivl * DAY;
    }
    this.settings.cards[card.id] = { ivl, due };
    await this.saveSettings();
  },
});
