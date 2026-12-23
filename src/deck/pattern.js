/* ------------------------------------------------------------------ */
/* Live pattern background (WebGL)                                     */
/* One canvas behind a view. Cards are solid in the middle, so the     */
/* pattern only shows at card edges and, very faintly, in the gaps.    */
/* ------------------------------------------------------------------ */

const PATTERNS = [
  'damascus', 'prism', 'meteorite', 'topo', 'hex', 'datastream', 'blackice',
  'wormhole', 'wireframe', 'hud', 'dunes', 'signal', 'sparkle', 'ridgeline', 'planet', 'orbits', 'sonar', 'glitch', 'zebra',
  'none',
];
const PATTERN_LABEL = {
  damascus: 'Damascus', meteorite: 'Meteorite', topo: 'Topo', prism: 'Prism', hex: 'Hex mesh',
  datastream: 'Datastream', blackice: 'Black ICE', none: 'None',
  wormhole: 'Wormhole', wireframe: 'Wireframe', hud: 'HUD', dunes: 'Dunes', signal: 'Signal', sparkle: 'Sparkle',
  ridgeline: 'Ridgeline', planet: 'Planet', orbits: 'Orbits', sonar: 'Sonar', glitch: 'Glitch', zebra: 'Zebra',
};
const STRENGTHS = ['off', 'subtle', 'bold'];
const STRENGTH_LABEL = { off: 'Off', subtle: 'Subtle', bold: 'Bold' };
// 10% softer than the first 1.3.0 build (Yobz, 2 Nov)
const STRENGTH_ALPHA = { subtle: [0.063, 0.45], bold: [0.117, 0.765] };
const LOOP_MS = 40000; // the pre-2.5 patterns loop seamlessly over this
const PAT_STILL_S = 137; // the 2.5 patterns' clock (seconds) starts here: also the still frame with reduced motion
const PAT_WRAP_S = 3600; // and wraps hourly, so float precision never degrades
// One clock for every pattern view: each view running its own made the same pattern drift apart between
// panes and jump on every tab switch (user, 8 Dec 2026). Every animating view adds the time since the last tick
// (any view), so it runs at real speed however many views draw; one timebase (popouts have their own rAF clock).
const PAT_CLOCK = { t: 0, secs: PAT_STILL_S, last: 0 };
function tickPatternClock(now) {
  const c = PAT_CLOCK;
  if (c.last) {
    const gap = now - c.last;
    const dt = gap > 250 || gap < 0 ? 0 : gap; // after a pause (no view animating): carry on, don't jump
    c.t = (c.t + dt / LOOP_MS) % 1;
    c.secs = (c.secs + dt / 1000) % PAT_WRAP_S;
  }
  c.last = now;
}

// Closed views hand their canvas + live WebGL context to the next view: creating and losing a context
// on every view switch blanked the view white for a frame on Wayland/Mesa (user, 1 Dec 2026).
const PAT_POOL = [];
const PAT_POOL_MAX = 3;
function drainPatternPool() {
  for (const kit of PAT_POOL.splice(0)) {
    const ext = kit.gl.getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
  }
}

class PatternLayer {
  /**
   * host: element that does NOT scroll (position: relative); scroller: the
   * scrolling element inside it; cardSel: selector of the "window" cards.
   */
  constructor(plugin, host, scroller, cardSel, opts = {}) {
    this.plugin = plugin;
    this.host = host;
    this.scroller = scroller;
    this.cardSel = cardSel;
    this.lookFn = opts.look || null; // Look picker: a look of its own ({ pattern, strength, motion, alpha }) instead of the settings
    this.progs = new Map(); // pattern -> { pr, u }, compiled on first use
    this.raf = 0;
    this.dirty = true;
    let kit = PAT_POOL.pop();
    while (kit && kit.gl.isContextLost()) kit = PAT_POOL.pop();
    if (kit) {
      Object.assign(this, kit); // canvas, gl, buf, progs
      this.canvas.className = 'nd-pattern-canvas'; // not is-drawn: stays invisible until it shows this view
      host.prepend(this.canvas);
    } else {
      this.canvas = host.createEl('canvas', { cls: 'nd-pattern-canvas' });
      host.prepend(this.canvas);
      this.gl = this.canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false });
    }
    const gl = this.gl;
    if (!gl || (!kit && !this.setup())) {
      this.canvas.remove();
      this.canvas = null;
      return;
    }
    // Hidden (tab switched away): drop the shown frame. Shown again: draw before the browser paints,
    // so a blank (white on some GPUs) canvas is never on screen; is-drawn fades it back in.
    this.onResize = () => {
      this.dirty = true;
      if (!this.host.clientWidth || !this.host.clientHeight) {
        this.canvas.removeClass('is-drawn');
        this.drawn = false;
      } else if (!this.drawn) this.draw();
      this.kick();
    };
    this.ro = new ResizeObserver(this.onResize);
    this.ro.observe(host);
    this.onScroll = () => this.kick();
    scroller.addEventListener('scroll', this.onScroll, { passive: true });
    // Cards slide in (and lift on hover), and widgets mount after the view: redraw once things settle,
    // or the cut-outs stay where the cards were mid-animation (an offset second outline behind each card
    // whenever the pattern isn't animating, e.g. right after a reload with Obsidian in the background).
    this.onSettle = () => this.kick();
    scroller.addEventListener('animationend', this.onSettle, true);
    scroller.addEventListener('transitionend', this.onSettle, true);
    this.mo = new MutationObserver((recs) => {
      const isCard = (n) => n.nodeType === 1 && (n.matches(this.cardSel) || !!n.querySelector(this.cardSel));
      if (recs.some((r) => [...r.addedNodes].some(isCard) || [...r.removedNodes].some(isCard))) this.kick();
    });
    this.mo.observe(scroller, { childList: true, subtree: true });
    // mouse light (Meteorite): position in host pixels, strength fades in and out
    this.mouse = { x: -9999, y: -9999, s: 0, at: 0 };
    this.onMove = (e) => {
      if (this.plugin.activePattern() !== 'meteorite' || prefersReducedMotion()) return;
      const r = host.getBoundingClientRect();
      this.mouse.x = e.clientX - r.left;
      this.mouse.y = e.clientY - r.top;
      this.mouse.at = performance.now();
      this.kick();
    };
    this.onLeave = () => {
      this.mouse.at = 0;
      this.kick();
    };
    host.addEventListener('mousemove', this.onMove, { passive: true });
    host.addEventListener('mouseleave', this.onLeave);
    this.onWake = () => this.kick();
    this.listen();
    if (host.onWindowMigrated)
      this.offMigrate = host.onWindowMigrated(() => {
        this.listen();
        this.dirty = true;
        this.kick();
      });
    // a graphics driver reset (sleep, driver update) empties the canvas and its programs: build them again when it is back
    this.onLost = (e) => e.preventDefault();
    this.onRestored = () => {
      this.progs.clear();
      this.used = null;
      this.setup();
      this.kick();
    };
    if (this.canvas) {
      this.canvas.addEventListener('webglcontextlost', this.onLost);
      this.canvas.addEventListener('webglcontextrestored', this.onRestored);
    }
    this.unsub = plugin.onLook(() => {
      this.dirty = true;
      this.kick();
    });
    this.kick();
  }
  /** The window this view is in now (a popout has its own frames, focus and pixel ratio). */
  get win() {
    return this.host.ownerDocument.defaultView || window;
  }
  /** Follow the focus of the view's window; again after it moved to another one. */
  listen() {
    if (this.unlisten) this.unlisten();
    const win = this.win;
    const doc = win.document;
    win.addEventListener('focus', this.onWake);
    win.addEventListener('blur', this.onWake);
    doc.addEventListener('visibilitychange', this.onWake);
    this.unlisten = () => {
      win.removeEventListener('focus', this.onWake);
      win.removeEventListener('blur', this.onWake);
      doc.removeEventListener('visibilitychange', this.onWake);
      if (this.raf) win.cancelAnimationFrame(this.raf);
      this.raf = 0;
    };
  }
  /** Shared state: the full-screen triangle and blending. Programs come later, one per pattern (program()). */
  setup() {
    const gl = this.gl;
    this.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return true;
  }
  /** The program for one pattern, compiled the first time it is shown; null if it fails (pattern then stays empty). */
  program(name) {
    if (this.progs.has(name)) return this.progs.get(name);
    const gl = this.gl;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.warn(`Neon Deck pattern shader (${name})`, gl.getShaderInfoLog(s));
        return null;
      }
      return s;
    };
    let prog = null;
    const vs = PAT_GLSL[name] && sh(gl.VERTEX_SHADER, PAT_VERT);
    const fs = vs && sh(gl.FRAGMENT_SHADER, patFrag(name));
    if (vs && fs) {
      const pr = gl.createProgram();
      gl.attachShader(pr, vs);
      gl.attachShader(pr, fs);
      gl.linkProgram(pr);
      if (gl.getProgramParameter(pr, gl.LINK_STATUS)) {
        const u = {};
        for (const n of ['uRes', 'uView', 'uDpr', 'uOff', 'uT', 'uS', 'uCol', 'uMouse', 'uAOut', 'uAIn', 'uRad', 'uRects', 'uN', 'uSeeds', 'uSeeds2']) u[n] = gl.getUniformLocation(pr, n);
        prog = { pr, u, loc: gl.getAttribLocation(pr, 'p') };
        if (name === 'meteorite') {
          gl.useProgram(pr);
          this.seedMeteorite(u);
        }
      }
    }
    this.progs.set(name, prog);
    return prog;
  }
  seedMeteorite(u) {
    let r = 7;
    const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
    const a = [];
    const b = [];
    for (let i = 0; i < 16; i++) {
      a.push(rnd() * 1800, rnd() * 1500, rnd() * Math.PI, 0.55 + rnd() * 0.45);
      b.push(rnd(), rnd(), rnd(), 0);
    }
    this.gl.uniform4fv(u.uSeeds, new Float32Array(a));
    this.gl.uniform4fv(u.uSeeds2, new Float32Array(b));
  }
  look() {
    if (this.lookFn) {
      const l = this.lookFn();
      return { ...l, on: l.pattern !== 'none' && l.strength !== 'off' };
    }
    const s = this.plugin.settings;
    const pattern = this.plugin.activePattern();
    const strength = s.patternStrength;
    return { pattern, strength, on: pattern !== 'none' && strength !== 'off' };
  }
  animating() {
    const s = this.plugin.settings;
    return (
      (this.lookFn ? this.lookFn().motion : s.patternMotion) &&
      !prefersReducedMotion() &&
      this.win.document.visibilityState === 'visible' &&
      this.win.document.hasFocus() &&
      this.host.isConnected &&
      this.host.offsetParent !== null
    );
  }
  kick() {
    if (!this.canvas || this.raf) return;
    this.raf = this.win.requestAnimationFrame(() => this.frame(performance.now())); // one timebase: popouts have their own rAF clock
  }
  frame(now) {
    this.raf = 0;
    if (!this.canvas || !this.host.isConnected) return;
    const anim = this.animating();
    if (anim) tickPatternClock(performance.now());
    // ease the mouse light toward on (moved in the last 0.7 s) or off
    const m = this.mouse;
    const target = m && m.at && now - m.at < 700 ? 1 : 0;
    if (m) m.s += (target - m.s) * 0.2;
    const fading = m && Math.abs(target - m.s) > 0.01;
    if (m && !fading) m.s = target;
    this.draw();
    // every display frame while animating (issue 93: smooth, not stepped); a frame costs well under 1 ms.
    // kick() keeps a single rAF loop: extra kicks (scroll, mouse) can't start a second one. Idle views draw only on change.
    if (anim || fading) this.kick();
  }
  draw() {
    const lk = this.look();
    // Glitch is nothing but flashes: with reduced motion it shows nothing at all
    if (lk.pattern === 'glitch' && prefersReducedMotion()) lk.on = false;
    // only touch the classes when on/off changes: setting them every frame made the page restyle ~20×/s
    if (this.shownOn !== lk.on) {
      this.shownOn = lk.on;
      this.canvas.toggleClass('is-hidden', !lk.on);
      this.host.toggleClass('nd-has-pattern', lk.on);
    }
    if (!lk.on) return;
    const gl = this.gl;
    if (gl.isContextLost()) return; // onRestored draws again
    const dpr = Math.min(this.win.devicePixelRatio || 1, 1.5);
    const W = this.host.clientWidth;
    const H = this.host.clientHeight;
    if (!W || !H) return;
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
    }
    if (this.dirty) {
      const cs = getComputedStyle(this.host);
      this.col = parseColor(cs.getPropertyValue('--nd-pattern').trim() || '#e5506a');
      this.radius = parseFloat(cs.getPropertyValue('--nd-radius')) || 22;
      this.dirty = false;
    }
    const hr = this.host.getBoundingClientRect();
    const rects = [];
    for (const el of this.scroller.querySelectorAll(this.cardSel)) {
      const r = el.getBoundingClientRect();
      if (r.bottom < hr.top || r.top > hr.bottom || !r.width) continue;
      rects.push(r.left - hr.left, r.top - hr.top, r.width, r.height);
      if (rects.length >= MAX_RECTS * 4) break;
    }
    const n = rects.length / 4;
    this.lastRects = rects.slice(); // what the cut-outs were drawn from (handy when checking alignment)
    while (rects.length < MAX_RECTS * 4) rects.push(0, 0, 0, 0);
    const [aOut, aIn] = lk.alpha || STRENGTH_ALPHA[lk.strength] || STRENGTH_ALPHA.subtle;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const prog = this.program(lk.pattern);
    if (!prog) return;
    if (this.used !== prog) {
      this.used = prog;
      gl.useProgram(prog.pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
      gl.enableVertexAttribArray(prog.loc);
      gl.vertexAttribPointer(prog.loc, 2, gl.FLOAT, false, 0, 0);
    }
    this.u = prog.u;
    gl.uniform2f(this.u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.u.uView, W, H);
    gl.uniform1f(this.u.uS, PAT_CLOCK.secs);
    gl.uniform1f(this.u.uDpr, dpr);
    gl.uniform1f(this.u.uOff, this.scroller.scrollTop);
    gl.uniform1f(this.u.uT, PAT_CLOCK.t);
    gl.uniform3f(this.u.uCol, ...this.col);
    gl.uniform3f(this.u.uMouse, this.mouse ? this.mouse.x : -9999, this.mouse ? this.mouse.y : -9999, this.mouse ? this.mouse.s : 0);
    gl.uniform1f(this.u.uAOut, aOut);
    gl.uniform1f(this.u.uAIn, aIn);
    gl.uniform1f(this.u.uRad, this.radius);
    gl.uniform4fv(this.u.uRects, new Float32Array(rects));
    gl.uniform1f(this.u.uN, n);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!this.drawn) this.canvas.addClass('is-drawn'), (this.drawn = true); // shown only once it has a frame: no blank flash
  }
  destroy() {
    if (this.unlisten) this.unlisten(); // stops the frame loop too
    if (this.offMigrate) this.offMigrate();
    window.clearTimeout(this.timer);
    this.timer = 0;
    if (this.ro) this.ro.disconnect();
    if (this.scroller && this.onScroll) this.scroller.removeEventListener('scroll', this.onScroll);
    if (this.scroller && this.onSettle) {
      this.scroller.removeEventListener('animationend', this.onSettle, true);
      this.scroller.removeEventListener('transitionend', this.onSettle, true);
    }
    if (this.mo) this.mo.disconnect();
    if (this.onMove) this.host.removeEventListener('mousemove', this.onMove);
    if (this.onLeave) this.host.removeEventListener('mouseleave', this.onLeave);
    if (this.unsub) this.unsub();
    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.onLost);
      this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
      this.canvas.remove();
    }
    if (this.gl && this.canvas && !this.gl.isContextLost() && PAT_POOL.length < PAT_POOL_MAX) PAT_POOL.push({ canvas: this.canvas, gl: this.gl, buf: this.buf, progs: this.progs });
    else if (this.gl) {
      const ext = this.gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    }
    this.canvas = null;
    this.gl = null; // a second destroy must not lose a context that is now pooled
  }
}
/** CSS colour -> [r,g,b] in 0..1 */
let colorCtx = null; // one canvas for every colour, not one per call
function parseColor(str) {
  const c = (colorCtx = colorCtx || document.createElement('canvas').getContext('2d'));
  c.fillStyle = '#000';
  c.fillStyle = str;
  const v = c.fillStyle;
  if (v.startsWith('#')) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  const m = v.match(/[\d.]+/g) || [0, 0, 0];
  return m.slice(0, 3).map((x) => Number(x) / 255);
}

