/* ---- Picture pattern (2.5.0 item 10): Creation. Baked once into a texture (a few ms); per frame the shader
   only samples it. Results are shared by every view. ---- */
const PAGE_W = 1440; // the wireframe arms are drawn at this size, then cover the view
const PAGE_H = 900;
const PAT_BAKES = new Map(); // key -> Promise<{ kind, data|canvas, w, h, ... }>

/* ---------- Creation: a picture from the vault as a halftone ---------- */
/**
 * Per cell of a 320-wide grid: R = dot size (subject x shading), G = a faint ink edge. The figures of a fresco are
 * found by their warm colour, so the pale wall drops out; a picture without a clear warm subject uses its shading only.
 */
async function creationBake(app, path, dark) {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return null;
  let img;
  try {
    // the file's bytes, decoded locally (no URL, nothing leaves the machine)
    img = await createImageBitmap(new Blob([await app.vault.readBinary(f)]));
  } catch (e) {
    console.warn('Neon Deck: could not read the pattern picture', path, e);
    return null;
  }
  const w = 320;
  const h = Math.max(1, Math.round((w * img.height) / img.width));
  const cv = createEl('canvas', { attr: { width: String(w), height: String(h) } });
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.filter = 'blur(0.6px)';
  cx.drawImage(img, 0, 0, w, h);
  const aspect = img.width / img.height;
  img.close();
  const px = cx.getImageData(0, 0, w, h).data;
  const n = w * h;
  const lum = new Float32Array(n);
  const fig = new Float32Array(n);
  const ss = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  let cover = 0;
  for (let i = 0; i < n; i++) {
    const r = px[i * 4] / 255;
    const g = px[i * 4 + 1] / 255;
    const b = px[i * 4 + 2] / 255;
    lum[i] = r * 0.3 + g * 0.59 + b * 0.11;
    fig[i] = ss(0.13, 0.24, r - b);
    if (fig[i] > 0.5) cover++;
  }
  const useFig = cover / n > 0.03 && cover / n < 0.7;
  const data = new Uint8Array(n * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const subj = useFig ? fig[i] : 1;
      const shade = dark ? lum[i] : 1 - lum[i];
      // edges: luminance gradient (a cheap Sobel), only on the subject
      const L = (dx, dy) => lum[Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))];
      const gx = L(1, -1) + 2 * L(1, 0) + L(1, 1) - L(-1, -1) - 2 * L(-1, 0) - L(-1, 1);
      const gy = L(-1, 1) + 2 * L(0, 1) + L(1, 1) - L(-1, -1) - 2 * L(0, -1) - L(1, -1);
      const e = Math.min(1, Math.max(0, (Math.hypot(gx, gy) * 0.25 - 0.035) * 10)) * (0.35 + 0.65 * subj);
      data[i * 4] = Math.round(255 * subj * (0.25 + 0.75 * Math.pow(shade, 1.2)));
      data[i * 4 + 1] = Math.round(255 * e);
      data[i * 4 + 3] = 255;
    }
  return { kind: 'image', data, w, h, aspect };
}

/* ---------- Creation without a picture: two wireframe arms reaching toward each other ---------- */
function creationWire() {
  const cv = createEl('canvas', { attr: { width: String(PAGE_W), height: String(PAGE_H) } });
  const x = cv.getContext('2d');
  x.lineJoin = 'round';
  const chain = (start, ang, segs) => {
    const pts = [{ p: start, r: segs[0][2] }];
    let a = ang;
    let p = start;
    for (const [len, da, r2] of segs) {
      a += da;
      p = [p[0] + Math.cos(a) * len, p[1] + Math.sin(a) * len];
      pts.push({ p, r: r2 });
    }
    return pts;
  };
  const shapes = (o) => {
    const S = [{ pts: [{ p: [-460, 8], r: 44 }, { p: [-200, 4], r: 38 }, { p: [0, 0], r: 30 }], arm: true }];
    S.push({ pts: [{ p: [0, -14], r: 24 }, { p: [95, -26], r: 20 }] }, { pts: [{ p: [0, 6], r: 26 }, { p: [100, 0], r: 22 }] }, { pts: [{ p: [5, 20], r: 22 }, { p: [92, 24], r: 18 }] });
    for (const [y, curl, r, L] of [[-30, o.idx, 11, [52, 34, 28]], [-8, o.mid, 11.5, [56, 36, 28]], [12, o.ring, 11, [52, 33, 26]], [30, o.pinky, 9.5, [42, 26, 22]]])
      S.push({ pts: chain([95, y], (o.spread * y) / 40, [[L[0], curl[0], r * 0.95], [L[1], curl[1], r * 0.85], [L[2], curl[2], r * 0.72]]) });
    S.push({ pts: chain([30, -22], o.thumbA, [[46, 0, 13], [38, o.thumbC, 11], [30, o.thumbC * 0.8, 9]]) });
    return S;
  };
  const tf = ([lx, ly], H) => {
    const yy = ly * (H.flip ? -1 : 1);
    const ca = Math.cos(H.a);
    const sa = Math.sin(H.a);
    return [H.x + (lx * ca - yy * sa) * H.s, H.y + (lx * sa + yy * ca) * H.s];
  };
  const capsule = (A, B, ra, rb) => {
    const dx = B[0] - A[0];
    const dy = B[1] - A[1];
    const L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L;
    const ny = dx / L;
    const a = Math.atan2(dy, dx);
    x.moveTo(A[0] + nx * ra, A[1] + ny * ra);
    x.lineTo(B[0] + nx * rb, B[1] + ny * rb);
    x.arc(B[0], B[1], rb, a + Math.PI / 2, a - Math.PI / 2, true);
    x.lineTo(A[0] - nx * ra, A[1] - ny * ra);
    x.arc(A[0], A[1], ra, a - Math.PI / 2, a + Math.PI / 2, true);
    x.closePath();
  };
  const hand = (H, o) => {
    const segs = [];
    for (const sh of shapes(o)) for (let i = 0; i < sh.pts.length - 1; i++) segs.push([tf(sh.pts[i].p, H), tf(sh.pts[i + 1].p, H), sh.pts[i].r * H.s, sh.pts[i + 1].r * H.s, sh]);
    // union outline: a fat fill, then the same shape a little thinner punched out
    const pass = (grow) => {
      x.beginPath();
      for (const [A, B, ra, rb] of segs) capsule(A, B, ra + grow, rb + grow);
      x.fill();
    };
    x.fillStyle = '#fff';
    pass(1.1);
    x.globalCompositeOperation = 'destination-out';
    pass(0);
    x.globalCompositeOperation = 'source-over';
    // cross-section rings along every segment, denser on the arm
    x.strokeStyle = '#fff';
    x.lineWidth = 0.9;
    for (const [A, B, ra, rb, sh] of segs) {
      const dx = B[0] - A[0];
      const dy = B[1] - A[1];
      const L = Math.hypot(dx, dy);
      const a = Math.atan2(dy, dx);
      const n = Math.max(1, Math.floor(L / ((sh.arm ? 18 : 13) * H.s)));
      for (let k = 1; k <= n; k++) {
        const u = k / (n + 1);
        const r = ra + (rb - ra) * u;
        x.globalAlpha = sh.arm ? 0.32 : 0.5;
        x.beginPath();
        x.ellipse(A[0] + dx * u, A[1] + dy * u, r * 0.28, r * 0.97, a, -Math.PI / 2, Math.PI / 2);
        x.stroke();
      }
      if (sh.arm) {
        x.globalAlpha = 0.25;
        for (const f of [-0.5, 0, 0.5]) {
          x.beginPath();
          x.moveTo(A[0] - (dy / L) * ra * f, A[1] + (dx / L) * ra * f);
          x.lineTo(B[0] - (dy / L) * rb * f, B[1] + (dx / L) * rb * f);
          x.stroke();
        }
      }
    }
    x.globalAlpha = 1;
  };
  hand({ x: 540, y: 500, a: -0.13, s: 1.08, flip: false }, { idx: [0.12, 0.22, 0.18], mid: [0.55, 0.75, 0.55], ring: [0.75, 0.85, 0.6], pinky: [0.9, 0.9, 0.6], spread: 0.15, thumbA: 0.35, thumbC: 0.25 });
  hand({ x: 1028, y: 430, a: Math.PI - 0.2, s: 1.12, flip: true }, { idx: [-0.04, 0, 0.02], mid: [0.3, 0.55, 0.4], ring: [0.45, 0.7, 0.5], pinky: [0.55, 0.8, 0.55], spread: 0.12, thumbA: 0.5, thumbC: 0.2 });
  return { kind: 'wire', canvas: cv, w: PAGE_W, h: PAGE_H, aspect: PAGE_W / PAGE_H };
}

/** Cache key for Creation: the picture, its last change (a picture added or replaced later bakes again), the mode. */
function creationKey(plugin, dark) {
  const path = normalizePath(plugin.settings.patternImage || '');
  const f = plugin.app.vault.getAbstractFileByPath(path);
  return `creation|${path}|${f instanceof TFile ? f.stat.mtime : 'none'}|${dark ? 1 : 0}`;
}
/** The Creation texture for this look: the picture's halftone, or the wireframe arms when there is no picture. */
function creationTexture(plugin, dark) {
  const path = normalizePath(plugin.settings.patternImage || '');
  const key = creationKey(plugin, dark);
  if (!PAT_BAKES.has(key)) PAT_BAKES.set(key, creationBake(plugin.app, path, dark).then((r) => r || creationWire()));
  return PAT_BAKES.get(key);
}
