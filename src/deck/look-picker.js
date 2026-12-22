/* ---- Look picker (2.5.0 item 11): one popup for theme, pattern, mode, strength and motion, with a live preview.
   Hover / arrow keys preview inside the popup only; the vault changes on Apply; Esc / Cancel leaves everything as it was. ---- */
const THEME_DESC = {
  marathon: 'Graphite with signal red for structure and acid lime for done.',
  cyberpunk: 'Night-city black with hot yellow and cyan.',
  calm: 'Muted pastels, low contrast, easy on the eyes.',
  paper: 'Warm paper and ink, made for reading.',
  night: 'Deep amber for late sessions.',
  phosphor: 'Old green-screen terminal glow.',
  blueprint: 'Drafting-table blue lines on dark.',
  strawberry: 'Soft pink and cream.',
  blackice: 'Black and white with an electric purple edge.',
  ultraviolet: 'Lavender with an acid lime accent.',
  retrofuture: 'Warm black, coral structure, neon cyan.',
  hardgrid: 'Concrete grey and ink, neon yellow only as fills.',
  sigil: 'Black chrome with neon magenta.',
  gothic: 'Monochrome ink and bone, blood crimson as the only accent.',
};
const PATTERN_DESC = {
  auto: 'Follows the theme.',
  damascus: 'Folded steel layers in a halftone, with a passing light wave.',
  prism: 'Isometric cubes on three layers sliding past each other.',
  meteorite: 'Crystal lamellae; a light follows your mouse.',
  topo: 'Contour lines that flow, with a pulse rippling outward.',
  hex: 'A drifting hex mesh; rings of light spread through it.',
  datastream: 'Rows of data scrolling past, with a scan band.',
  blackice: 'A low-poly mesh whose corners keep drifting.',
  wormhole: 'A perspective grid tunnel flowing inward.',
  wireframe: 'Wire globes floating over a grid floor.',
  hud: 'Sparse HUD marks that blink, turn and slide; a scan band passes.',
  dunes: 'Wind-blown sand ripples drifting in patches.',
  signal: 'Oscilloscope traces with noisy envelopes.',
  sparkle: 'Four-point stars that twinkle and rise.',
  ridgeline: 'Wireframe terrain ridges flowing toward you.',
  planet: 'A halftone gas giant with a ring and a moon.',
  orbits: 'Three atom systems with precessing orbits.',
  sonar: 'Rings and a sweeping beam from two emitters.',
  glitch: 'Mostly empty; short bands of noise flash and fade.',
  zebra: 'Liquid marble stripes in drifting patches.',
  none: 'No pattern.',
};
const LOOK_NEW = new Set(['ultraviolet', 'retrofuture', 'hardgrid', 'sigil', 'gothic', 'wormhole', 'wireframe', 'hud', 'dunes', 'signal', 'sparkle', 'ridgeline', 'planet', 'orbits', 'sonar', 'glitch', 'zebra']);
const LOOK_MODES = [['dark', 'Dark'], ['light', 'Light'], ['auto', 'Auto']];
const LOOK_TOKENS = ['--nd-bg', '--nd-surface', '--nd-surface2', '--nd-line', '--nd-text', '--nd-muted', '--nd-accent', '--nd-go', '--nd-pattern', '--nd-radius'];

/** A theme's token values for one mode, read from the loaded stylesheet (body.nd-theme-x[.theme-mode] rules). */
function themeTokens(theme, dark) {
  const out = {};
  const mode = dark ? 'theme-dark' : 'theme-light';
  const other = dark ? 'theme-light' : 'theme-dark';
  for (const sheet of [...document.styleSheets]) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch (e) {
      continue; // another origin's sheet
    }
    for (const r of rules || []) {
      const sel = r.selectorText || '';
      if (!sel.includes(`.nd-theme-${theme}`) || sel.includes(other) || sel.includes(':')) continue;
      if (sel.includes('theme-') && !sel.includes(mode) && sel.replace(`nd-theme-${theme}`, '').includes('theme-')) continue;
      for (const k of LOOK_TOKENS) {
        const v = r.style.getPropertyValue(k);
        if (v) out[k] = v.trim();
      }
    }
  }
  return out;
}
const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;

class LookPicker extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    const s = plugin.settings;
    const base = (this.app.vault.getConfig && this.app.vault.getConfig('theme')) || (plugin.isDark() ? 'obsidian' : 'moonstone');
    this.orig = { theme: s.theme, pattern: s.pattern, strength: s.patternStrength, motion: s.patternMotion, mode: base === 'system' ? 'auto' : base === 'moonstone' ? 'light' : 'dark' };
    this.sel = { ...this.orig };
    this.hover = null;
  }
  /** The look shown in the preview: the chosen one, or what the mouse / keys point at. */
  cur() {
    return { ...this.sel, ...(this.hover || {}) };
  }
  dark(c = this.cur()) {
    return c.mode === 'auto' ? systemDark() : c.mode === 'dark';
  }
  patternOf(c) {
    return c.pattern === 'auto' ? THEME_PATTERN[c.theme] || 'none' : c.pattern;
  }
  onOpen() {
    const m = this.modalEl;
    m.addClass('nd-root', 'nd-look-modal');
    this.titleEl.remove();
    const c = this.contentEl;
    c.addClass('nd-lp');
    const left = c.createDiv('nd-lp-left');
    const head = left.createDiv('nd-lp-head');
    head.createDiv({ cls: 'nd-lp-title', text: 'Look' });
    const tabs = head.createDiv({ cls: 'nd-lp-tabs', attr: { role: 'tablist' } });
    this.tabBtns = {};
    for (const [k, l] of [['themes', 'Themes'], ['patterns', 'Patterns']]) {
      const b = tabs.createEl('button', { cls: 'nd-lp-tab', text: l, attr: { type: 'button', role: 'tab' } });
      b.addEventListener('click', () => this.showTab(k));
      this.tabBtns[k] = b;
    }
    const search = head.createEl('input', { cls: 'nd-input nd-lp-search', attr: { type: 'search', placeholder: 'Search looks…', 'aria-label': 'Search looks' } });
    search.addEventListener('input', () => this.filter(search.value));
    this.scroll = left.createDiv('nd-lp-scroll');
    this.sections = {};
    this.grids = {};
    for (const [k, title, items] of [
      ['themes', `Themes · ${THEMES.length}`, THEMES],
      ['patterns', 'Pattern', ['auto', ...PATTERNS]],
    ]) {
      const sec = (this.sections[k] = this.scroll.createDiv('nd-lp-section'));
      this.secTitle = this.secTitle || {};
      this.secTitle[k] = sec.createDiv({ cls: 'nd-lp-label', text: title });
      const grid = (this.grids[k] = sec.createDiv({ cls: `nd-lp-grid is-${k}`, attr: { role: 'listbox', 'aria-label': k } }));
      grid.createDiv('nd-lp-ring');
      for (const v of items) (k === 'themes' ? this.themeCard : this.patternCard).call(this, grid, v);
      grid.addEventListener('mouseleave', () => this.setHover(null));
    }
    // right: live preview + options
    const right = c.createDiv('nd-lp-right');
    this.prev = right.createDiv('nd-lp-preview');
    const inner = this.prev.createDiv('nd-lp-preview-inner');
    inner.createDiv({ cls: 'nd-lp-live', text: 'live preview' });
    const cards = inner.createDiv('nd-lp-cards');
    for (let i = 0; i < 3; i++) {
      const cd = cards.createDiv('nd-lp-card');
      cd.createDiv('nd-lp-bar');
      cd.createDiv('nd-lp-bar is-go');
    }
    this.layer = new PatternLayer(this.plugin, this.prev, inner, '.nd-lp-card', { look: () => this.previewLook() });
    this.nameEl = right.createDiv('nd-lp-name');
    this.descEl = right.createDiv('nd-lp-desc');
    const row = (label, opts, key) => {
      const r = right.createDiv('nd-lp-row');
      r.createSpan({ text: label });
      return pills(r, opts, this.sel[key], (v) => v != null && ((this.sel[key] = v), this.update()));
    };
    this.modePills = row('Mode', LOOK_MODES, 'mode');
    this.strPills = row('Strength', STRENGTHS.map((x) => [x, STRENGTH_LABEL[x]]), 'strength');
    this.motionPills = row('Motion', [[true, 'Animated'], [false, 'Still']], 'motion');
    right.createDiv('nd-lp-grow');
    const foot = right.createDiv('nd-lp-foot');
    foot.createEl('button', { cls: 'nd-lp-cancel', text: 'Cancel', attr: { type: 'button' } }).addEventListener('click', () => this.close());
    foot.createEl('button', { cls: 'mod-cta nd-lp-apply', text: 'Apply', attr: { type: 'button' } }).addEventListener('click', () => this.apply());
    right.createDiv({ cls: 'nd-lp-hint', text: '← → ↑ ↓ choose · Tab switches · Enter apply · Esc cancel · hover previews' });
    // thumbnails: one more small layer, drawn once per pattern into a bitmap
    this.thumbHost = document.body.createDiv('nd-lp-thumbhost nd-root');
    this.thumbLook = 'none';
    this.thumbLayer = new PatternLayer(this.plugin, this.thumbHost, this.thumbHost, '.nd-lp-none', { look: () => ({ pattern: this.thumbLook, strength: 'bold', motion: false, alpha: [0.6, 0.6] }) });
    this.focus = 'themes';
    this.keys = (e) => this.onKey(e);
    m.addEventListener('keydown', this.keys);
    this.update(true);
    window.requestAnimationFrame(() => this.moveRings());
  }
  themeCard(grid, t) {
    const card = grid.createEl('button', { cls: 'nd-lp-item nd-lp-theme', attr: { type: 'button', role: 'option', 'data-v': t, 'aria-label': `Theme ${THEME_LABEL[t]}` } });
    const mini = card.createDiv('nd-lp-mini');
    const a = mini.createDiv('nd-lp-mini-pane');
    a.createDiv('nd-lp-mini-bar is-accent');
    a.createDiv('nd-lp-mini-bar is-go');
    mini.createDiv('nd-lp-mini-pane').createDiv('nd-lp-mini-bar is-line');
    const foot = card.createDiv('nd-lp-item-foot');
    foot.createSpan({ cls: 'nd-lp-item-name', text: THEME_LABEL[t] });
    foot.createSpan('nd-lp-dot is-accent');
    foot.createSpan('nd-lp-dot is-go');
    if (LOOK_NEW.has(t)) foot.createSpan({ cls: 'nd-lp-new', text: 'new' });
    this.wireItem(card, 'themes', { theme: t });
  }
  patternCard(grid, p) {
    const card = grid.createEl('button', { cls: 'nd-lp-item nd-lp-pattern', attr: { type: 'button', role: 'option', 'data-v': p, 'aria-label': `Pattern ${p === 'auto' ? 'Theme default' : PATTERN_LABEL[p]}` } });
    card.createEl('canvas', { cls: 'nd-lp-thumb', attr: { width: '192', height: '108' } });
    const foot = card.createDiv('nd-lp-item-foot');
    foot.createSpan({ cls: 'nd-lp-item-name', text: p === 'auto' ? 'Theme default' : PATTERN_LABEL[p] });
    if (LOOK_NEW.has(p)) foot.createSpan({ cls: 'nd-lp-new', text: 'new' });
    this.wireItem(card, 'patterns', { pattern: p });
  }
  wireItem(card, grid, patch) {
    card.addEventListener('mouseenter', () => this.setHover(patch));
    card.addEventListener('focus', () => (this.focus = grid));
    card.addEventListener('click', () => {
      Object.assign(this.sel, patch);
      this.hover = null;
      this.focus = grid;
      this.update();
    });
    card.addEventListener('dblclick', () => this.apply());
  }
  setHover(patch) {
    this.hover = patch;
    this.update();
  }
  previewLook() {
    const c = this.cur();
    return { pattern: this.patternOf(c), strength: c.strength, motion: c.motion };
  }
  /** Theme colours on the preview and the cards, the selection rings, the text, the thumbnails. */
  update(first) {
    const c = this.cur();
    const dark = this.dark(c);
    const tk = themeTokens(c.theme, dark);
    for (const [k, v] of Object.entries(tk)) this.prev.style.setProperty(k, v);
    this.layer.dirty = true;
    this.layer.kick();
    if (first || this.cardsDark !== dark) {
      this.cardsDark = dark;
      for (const card of this.grids.themes.querySelectorAll('.nd-lp-theme')) for (const [k, v] of Object.entries(themeTokens(card.dataset.v, dark))) card.style.setProperty(k, v);
    }
    const key = `${c.theme}|${dark}`;
    if (this.thumbKey !== key) {
      this.thumbKey = key;
      this.drawThumbs(tk);
    }
    for (const [g, k] of [['themes', 'theme'], ['patterns', 'pattern']])
      for (const el of this.grids[g].querySelectorAll('.nd-lp-item')) {
        el.toggleClass('is-selected', el.dataset.v === this.sel[k]);
        el.setAttr('aria-selected', String(el.dataset.v === this.sel[k]));
      }
    const pat = this.patternOf(c);
    const onPattern = this.hover && this.hover.pattern;
    this.nameEl.setText(onPattern ? (c.pattern === 'auto' ? `Theme default · ${PATTERN_LABEL[pat]}` : PATTERN_LABEL[pat]) : THEME_LABEL[c.theme]);
    this.descEl.setText(onPattern ? PATTERN_DESC[c.pattern] || '' : `${THEME_DESC[c.theme] || ''} Pattern: ${PATTERN_LABEL[pat]}, ${(PATTERN_DESC[pat] || '').replace(/^./, (x) => x.toLowerCase())}`);
    this.secTitle.patterns.setText(`Pattern · theme default: ${PATTERN_LABEL[THEME_PATTERN[c.theme] || 'none']}`);
    this.modePills.set(this.sel.mode);
    this.strPills.set(this.sel.strength);
    this.motionPills.set(this.sel.motion);
    markOn(Object.entries(this.tabBtns), this.focus, 'is-on');
    this.moveRings();
  }
  /** Every pattern once at thumbnail size in the chosen theme's colour, copied out as a bitmap. */
  drawThumbs(tk) {
    const L = this.thumbLayer;
    if (!L || !L.canvas) return;
    for (const [k, v] of Object.entries(tk)) this.thumbHost.style.setProperty(k, v);
    L.dirty = true;
    for (const card of this.grids.patterns.querySelectorAll('.nd-lp-pattern')) {
      const p = card.dataset.v;
      this.thumbLook = p === 'auto' ? THEME_PATTERN[this.cur().theme] || 'none' : p;
      const ctx = card.querySelector('canvas').getContext('2d');
      ctx.clearRect(0, 0, 192, 108);
      if (this.thumbLook === 'none' || (this.thumbLook === 'glitch' && prefersReducedMotion())) continue;
      L.draw();
      ctx.drawImage(L.canvas, 0, 0, 192, 108);
    }
  }
  /** The ring glides to the selected card (transform only). */
  moveRings() {
    for (const [g, k] of [['themes', 'theme'], ['patterns', 'pattern']]) {
      const grid = this.grids[g];
      const ring = grid.querySelector('.nd-lp-ring');
      const el = [...grid.querySelectorAll('.nd-lp-item')].find((x) => x.dataset.v === this.sel[k] && x.isShown());
      ring.toggle(!!el);
      if (!el) continue;
      ring.style.width = `${el.offsetWidth}px`;
      ring.style.height = `${el.offsetHeight}px`;
      ring.style.transform = `translate(${el.offsetLeft}px, ${el.offsetTop}px)`;
    }
  }
  filter(q) {
    q = q.trim().toLowerCase();
    for (const el of this.contentEl.querySelectorAll('.nd-lp-item')) el.toggle(!q || el.textContent.toLowerCase().includes(q) || el.dataset.v.includes(q));
    this.moveRings();
  }
  showTab(k) {
    this.focus = k;
    this.sections[k].scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    this.update();
  }
  onKey(e) {
    if (e.target && e.target.matches && e.target.matches('input')) {
      if (e.key !== 'Enter' && e.key !== 'Escape' && e.key !== 'ArrowDown') return;
    }
    const onButton = e.target && e.target.matches && e.target.matches('button:not(.nd-lp-item, .nd-lp-tab)');
    if (onButton && (e.key === 'Enter' || e.key === 'Tab')) return; // the button's own key, and on to the next one
    const move = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 'down', ArrowUp: 'up' }[e.key];
    if (e.key === 'Enter') return e.preventDefault(), this.apply();
    // Tab goes themes -> patterns -> the buttons, Shift+Tab back: never a trap
    if (e.key === 'Tab') {
      if (e.shiftKey && this.focus === 'themes') return;
      if (!e.shiftKey && this.focus === 'patterns') return e.preventDefault(), this.modePills.el.querySelector('button').focus();
      e.preventDefault();
      return this.showTab(this.focus === 'themes' ? 'patterns' : 'themes');
    }
    if (!move) return; // Esc: the Modal closes, onClose() restores nothing because nothing was written
    e.preventDefault();
    const g = this.focus;
    const key = g === 'themes' ? 'theme' : 'pattern';
    const items = [...this.grids[g].querySelectorAll('.nd-lp-item')].filter((x) => x.isShown());
    let i = Math.max(0, items.findIndex((x) => x.dataset.v === this.sel[key]));
    const cols = items.filter((x) => x.offsetTop === items[0].offsetTop).length || 1;
    i = typeof move === 'number' ? i + move : i + (move === 'down' ? cols : -cols);
    const el = items[Math.min(items.length - 1, Math.max(0, i))];
    if (!el) return;
    this.sel[key] = el.dataset.v;
    this.hover = null;
    el.scrollIntoView({ block: 'nearest' });
    this.update();
  }
  async apply() {
    const s = this.sel;
    const p = this.plugin;
    if (s.mode !== this.orig.mode) {
      const base = s.mode === 'auto' ? 'system' : s.mode === 'light' ? 'moonstone' : 'obsidian';
      try {
        if (this.app.changeTheme) this.app.changeTheme(base);
        if (this.app.vault.setConfig) this.app.vault.setConfig('theme', base);
      } catch (e) {
        console.error('Neon Deck: could not change the mode', e);
      }
    }
    this.close();
    await p.setLook({ theme: s.theme, pattern: s.pattern, patternStrength: s.strength, patternMotion: s.motion }, true);
  }
  onClose() {
    this.modalEl.removeEventListener('keydown', this.keys);
    if (this.layer) this.layer.destroy();
    if (this.thumbLayer) this.thumbLayer.destroy();
    if (this.thumbHost) this.thumbHost.remove();
    this.layer = this.thumbLayer = null;
    this.contentEl.empty();
  }
}
