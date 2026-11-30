/* ------------------------------------------------------------------ */
/* Live pattern background (WebGL)                                     */
/* One canvas behind a view. Cards are solid in the middle, so the     */
/* pattern only shows at card edges and, very faintly, in the gaps.    */
/* ------------------------------------------------------------------ */

const PATTERNS = [
  'damascus', 'prism', 'meteorite', 'topo', 'hex', 'datastream', 'blackice',
  'wormhole', 'wireframe', 'hud', 'dunes', 'signal', 'sparkle', 'ridgeline', 'planet', 'orbits', 'sonar', 'glitch', 'zebra',
  'creation', 'none',
];
const PATTERN_LABEL = {
  damascus: 'Damascus', meteorite: 'Meteorite', topo: 'Topo', prism: 'Prism', hex: 'Hex mesh',
  datastream: 'Datastream', blackice: 'Black ICE', none: 'None',
  wormhole: 'Wormhole', wireframe: 'Wireframe', hud: 'HUD', dunes: 'Dunes', signal: 'Signal', sparkle: 'Sparkle',
  ridgeline: 'Ridgeline', planet: 'Planet', orbits: 'Orbits', sonar: 'Sonar', glitch: 'Glitch', zebra: 'Zebra',
  creation: 'Creation',
};
/** x, y, w, h of a picture with this aspect ratio covering a W x H view */
function patCover(W, H, aspect) {
  let w = W;
  let h = W / aspect;
  if (h < H) (h = H), (w = H * aspect);
  return [(W - w) / 2, (H - h) / 2, w, h];
}
const STRENGTHS = ['off', 'subtle', 'bold'];
const STRENGTH_LABEL = { off: 'Off', subtle: 'Subtle', bold: 'Bold' };
// 10% softer than the first 1.3.0 build (Yobz, 2 Nov)
const STRENGTH_ALPHA = { subtle: [0.063, 0.45], bold: [0.117, 0.765] };
const LOOP_MS = 40000; // the pre-2.5 patterns loop seamlessly over this
const PAT_STILL_S = 137; // the 2.5 patterns' clock (seconds) starts here: also the still frame with reduced motion
const PAT_WRAP_S = 3600; // and wraps hourly, so float precision never degrades

class PatternLayer {
  /**
   * host: element that does NOT scroll (position: relative); scroller: the
   * scrolling element inside it; cardSel: selector of the "window" cards.
   */
  constructor(plugin, host, scroller, cardSel) {
    this.plugin = plugin;
    this.host = host;
    this.scroller = scroller;
    this.cardSel = cardSel;
    this.t = 0;
    this.secs = PAT_STILL_S;
    this.last = 0;
    this.progs = new Map(); // pattern -> { pr, u }, compiled on first use
    this.raf = 0;
    this.dirty = true;
    this.canvas = host.createEl('canvas', { cls: 'nd-pattern-canvas' });
    host.prepend(this.canvas);
    const gl = this.canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false });
    this.gl = gl;
    if (!gl || !this.setup()) {
      this.canvas.remove();
      this.canvas = null;
      return;
    }
    this.onResize = () => {
      this.dirty = true;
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
    window.addEventListener('focus', this.onWake);
    window.addEventListener('blur', this.onWake);
    document.addEventListener('visibilitychange', this.onWake);
    this.unsub = plugin.onLook(() => {
      this.dirty = true;
      this.kick();
    });
    // Obsidian's own light/dark switch: colours change (and Creation bakes its light or dark halftone)
    this.cssRef = plugin.app.workspace.on('css-change', () => ((this.dirty = true), this.kick()));
    this.kick();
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
  /** The baked Creation texture, uploaded once per view; null while it is still baking. */
  texFor(name) {
    const dark = document.body.hasClass('theme-dark');
    const key = creationKey(this.plugin, dark);
    if (this.tex && this.tex.key === key) return this.tex;
    if (this.texWait !== key) {
      this.texWait = key;
      const bake = creationTexture(this.plugin, dark);
      bake.then(
        (info) => {
          if (!this.canvas || this.texWait !== key) return;
          this.upload(key, info);
          this.texWait = null;
          this.kick();
        },
        (e) => console.warn('Neon Deck pattern texture', e),
      );
    }
    return null;
  }
  upload(key, info) {
    const gl = this.gl;
    if (this.tex) gl.deleteTexture(this.tex.gl);
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (info.canvas) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, info.canvas);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, info.w, info.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, info.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.tex = { key, gl: t, info };
  }
  /** Where the picture sits (covering the view). */
  texUniforms(tex, W, H) {
    const gl = this.gl;
    const [ix, iy, iw, ih] = patCover(W, H, tex.info.aspect);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex.gl);
    gl.uniform1i(gl.getUniformLocation(this.used.pr, 'uTex'), 0);
    gl.uniform4f(gl.getUniformLocation(this.used.pr, 'uImg'), ix, iy, iw, ih);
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
    const s = this.plugin.settings;
    const pattern = this.plugin.activePattern();
    const strength = s.patternStrength;
    return { pattern, strength, on: pattern !== 'none' && strength !== 'off' };
  }
  animating() {
    const s = this.plugin.settings;
    return (
      s.patternMotion &&
      !prefersReducedMotion() &&
      document.visibilityState === 'visible' &&
      document.hasFocus() &&
      this.host.isConnected &&
      this.host.offsetParent !== null
    );
  }
  kick() {
    if (!this.canvas || this.raf) return;
    this.raf = window.requestAnimationFrame((now) => this.frame(now));
  }
  frame(now) {
    this.raf = 0;
    if (!this.canvas || !this.host.isConnected) return;
    const anim = this.animating();
    if (anim) {
      if (this.last) {
        const dt = Math.min(now - this.last, 250); // after a pause: carry on, don't jump
        this.t = (this.t + dt / LOOP_MS) % 1;
        this.secs = (this.secs + dt / 1000) % PAT_WRAP_S;
      }
      this.last = now;
    } else this.last = 0;
    // ease the mouse light toward on (moved in the last 0.7 s) or off
    const m = this.mouse;
    const target = m && m.at && now - m.at < 700 ? 1 : 0;
    if (m) m.s += (target - m.s) * 0.2;
    const fading = m && Math.abs(target - m.s) > 0.01;
    if (m && !fading) m.s = target;
    this.draw();
    // ~30 fps: every pattern moves visibly (2.5.0); a frame costs well under 1 ms. Idle views draw only on change.
    // Only one timer at a time: extra kicks (scroll, mouse) must not start extra loops.
    if ((anim || fading) && !this.timer) {
      this.timer = window.setTimeout(() => {
        this.timer = 0;
        this.kick();
      }, 33);
    }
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
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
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
    const [aOut, aIn] = STRENGTH_ALPHA[lk.strength] || STRENGTH_ALPHA.subtle;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    // the picture pattern: nothing until its texture is baked
    const tex = PAT_GLSL[lk.pattern] && PAT_GLSL[lk.pattern].tex ? this.texFor(lk.pattern) : null;
    if (PAT_GLSL[lk.pattern] && PAT_GLSL[lk.pattern].tex && !tex) return;
    const prog = this.program(tex && tex.info.kind === 'wire' ? 'creationwire' : lk.pattern);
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
    gl.uniform1f(this.u.uS, this.secs);
    gl.uniform1f(this.u.uDpr, dpr);
    gl.uniform1f(this.u.uOff, this.scroller.scrollTop);
    gl.uniform1f(this.u.uT, this.t);
    gl.uniform3f(this.u.uCol, ...this.col);
    gl.uniform3f(this.u.uMouse, this.mouse ? this.mouse.x : -9999, this.mouse ? this.mouse.y : -9999, this.mouse ? this.mouse.s : 0);
    gl.uniform1f(this.u.uAOut, aOut);
    gl.uniform1f(this.u.uAIn, aIn);
    gl.uniform1f(this.u.uRad, this.radius);
    gl.uniform4fv(this.u.uRects, new Float32Array(rects));
    gl.uniform1f(this.u.uN, n);
    if (tex) this.texUniforms(tex, W, H);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  destroy() {
    if (this.raf) window.cancelAnimationFrame(this.raf);
    this.raf = 0;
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
    window.removeEventListener('focus', this.onWake);
    window.removeEventListener('blur', this.onWake);
    document.removeEventListener('visibilitychange', this.onWake);
    if (this.unsub) this.unsub();
    if (this.cssRef) this.plugin.app.workspace.offref(this.cssRef);
    if (this.gl) {
      const ext = this.gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    }
    if (this.canvas) this.canvas.remove();
    this.canvas = null;
  }
}
/** CSS colour -> [r,g,b] in 0..1 */
function parseColor(str) {
  const c = document.createElement('canvas').getContext('2d');
  c.fillStyle = '#000';
  c.fillStyle = str;
  const v = c.fillStyle;
  if (v.startsWith('#')) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  const m = v.match(/[\d.]+/g) || [0, 0, 0];
  return m.slice(0, 3).map((x) => Number(x) / 255);
}

