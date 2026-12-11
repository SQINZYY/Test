// Masken-Werkzeuge: Kanten verfeinern (Guided Filter), Pinsel, Samsung-Freistellung ausrichten, Farbpalette.
// Masken sind Uint8Array (0–255) in der Arbeitsauflösung des Fotos.

/** Pixel (RGBA) eines Canvas. */
export function pixels(canvas) {
  return canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height).data;
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

// Kastenfilter (Mittelwert über (2r+1)²), getrennt nach Zeilen und Spalten, Ränder mit kleinerem Fenster.
function boxFilter(src, w, h, r, out, tmp) {
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let sum = 0;
    let n = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x++) {
      sum += src[o + x];
      n++;
    }
    for (let x = 0; x < w; x++) {
      tmp[o + x] = sum / n;
      const add = x + r + 1;
      const rem = x - r;
      if (add < w) {
        sum += src[o + add];
        n++;
      }
      if (rem >= 0) {
        sum -= src[o + rem];
        n--;
      }
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let n = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y++) {
      sum += tmp[y * w + x];
      n++;
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / n;
      const add = y + r + 1;
      const rem = y - r;
      if (add < h) {
        sum += tmp[add * w + x];
        n++;
      }
      if (rem >= 0) {
        sum -= tmp[rem * w + x];
        n--;
      }
    }
  }
  return out;
}

/**
 * Farb-Guided-Filter (He et al.) mit Unterabtastung: Die Maske folgt danach den Kanten im Foto
 * (Blütenblätter vor Himmel, Haare usw.). rgba = Foto-Pixel, mask = Rohmaske, beide w × h.
 */
export function guidedRefine(rgba, mask, w, h, opts = {}) {
  const s = Math.max(1, Math.round(Math.sqrt((w * h) / 260000)));
  const sw = Math.ceil(w / s);
  const sh = Math.ceil(h / s);
  const n = sw * sh;
  const r = Math.max(2, Math.round((opts.radius || 0.007 * Math.max(w, h)) / s));
  const eps = opts.eps || 4e-4;
  const R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n), P = new Float32Array(n);
  const cnt = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const sy = ((y / s) | 0) * sw;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const j = sy + ((x / s) | 0);
      R[j] += rgba[i * 4] / 255;
      G[j] += rgba[i * 4 + 1] / 255;
      B[j] += rgba[i * 4 + 2] / 255;
      P[j] += mask[i] / 255;
      cnt[j]++;
    }
  }
  for (let j = 0; j < n; j++) {
    const c = cnt[j] || 1;
    R[j] /= c;
    G[j] /= c;
    B[j] /= c;
    P[j] /= c;
  }
  const tmp = new Float32Array(n);
  const prod = new Float32Array(n);
  const mean = (a) => boxFilter(a, sw, sh, r, new Float32Array(n), tmp);
  const meanProd = (a, b) => {
    for (let j = 0; j < n; j++) prod[j] = a[j] * b[j];
    return boxFilter(prod, sw, sh, r, new Float32Array(n), tmp);
  };
  const mR = mean(R), mG = mean(G), mB = mean(B), mP = mean(P);
  const mRP = meanProd(R, P), mGP = meanProd(G, P), mBP = meanProd(B, P);
  const vRR = meanProd(R, R), vRG = meanProd(R, G), vRB = meanProd(R, B);
  const vGG = meanProd(G, G), vGB = meanProd(G, B), vBB = meanProd(B, B);
  const aR = new Float32Array(n), aG = new Float32Array(n), aB = new Float32Array(n), bb = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    const cR = mRP[j] - mR[j] * mP[j];
    const cG = mGP[j] - mG[j] * mP[j];
    const cB = mBP[j] - mB[j] * mP[j];
    const a11 = vRR[j] - mR[j] * mR[j] + eps;
    const a12 = vRG[j] - mR[j] * mG[j];
    const a13 = vRB[j] - mR[j] * mB[j];
    const a22 = vGG[j] - mG[j] * mG[j] + eps;
    const a23 = vGB[j] - mG[j] * mB[j];
    const a33 = vBB[j] - mB[j] * mB[j] + eps;
    // Inverse der symmetrischen 3×3-Matrix
    const i11 = a22 * a33 - a23 * a23;
    const i12 = a13 * a23 - a12 * a33;
    const i13 = a12 * a23 - a13 * a22;
    const i22 = a11 * a33 - a13 * a13;
    const i23 = a13 * a12 - a11 * a23;
    const i33 = a11 * a22 - a12 * a12;
    const det = a11 * i11 + a12 * i12 + a13 * i13;
    const x = (i11 * cR + i12 * cG + i13 * cB) / det;
    const yv = (i12 * cR + i22 * cG + i23 * cB) / det;
    const z = (i13 * cR + i23 * cG + i33 * cB) / det;
    aR[j] = x;
    aG[j] = yv;
    aB[j] = z;
    bb[j] = mP[j] - x * mR[j] - yv * mG[j] - z * mB[j];
  }
  const maR = mean(aR), maG = mean(aG), maB = mean(aB), mb = mean(bb);
  // In voller Auflösung: q = a·I + b mit bilinear vergrößerten a, b
  const out = new Uint8Array(w * h);
  const k = opts.contrast || 1.25;
  for (let y = 0; y < h; y++) {
    let fy = (y + 0.5) / s - 0.5;
    if (fy < 0) fy = 0;
    const y0 = Math.min(sh - 1, fy | 0);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      let fx = (x + 0.5) / s - 0.5;
      if (fx < 0) fx = 0;
      const x0 = Math.min(sw - 1, fx | 0);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = fx - x0;
      const j00 = y0 * sw + x0, j01 = y0 * sw + x1, j10 = y1 * sw + x0, j11 = y1 * sw + x1;
      const w00 = (1 - tx) * (1 - ty), w01 = tx * (1 - ty), w10 = (1 - tx) * ty, w11 = tx * ty;
      const ar = maR[j00] * w00 + maR[j01] * w01 + maR[j10] * w10 + maR[j11] * w11;
      const ag = maG[j00] * w00 + maG[j01] * w01 + maG[j10] * w10 + maG[j11] * w11;
      const ab = maB[j00] * w00 + maB[j01] * w01 + maB[j10] * w10 + maB[j11] * w11;
      const b = mb[j00] * w00 + mb[j01] * w01 + mb[j10] * w10 + mb[j11] * w11;
      const i = y * w + x;
      let q = (ar * rgba[i * 4] + ag * rgba[i * 4 + 1] + ab * rgba[i * 4 + 2]) / 255 + b;
      q = (q - 0.5) * k + 0.5;
      out[i] = q <= 0.03 ? 0 : q >= 0.985 ? 255 : Math.round(q * 255);
    }
  }
  return out;
}

/** Weicher runder Pinsel entlang einer Strecke. add = Motiv malen, sonst radieren. */
export function brushLine(mask, w, h, x0, y0, x1, y1, radius, add) {
  const dist = Math.hypot(x1 - x0, y1 - y0);
  const steps = Math.max(1, Math.ceil(dist / Math.max(1, radius * 0.25)));
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    brushDot(mask, w, h, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius, add);
  }
}

function brushDot(mask, w, h, cx, cy, r, add) {
  const xa = Math.max(0, Math.floor(cx - r)), xb = Math.min(w - 1, Math.ceil(cx + r));
  const ya = Math.max(0, Math.floor(cy - r)), yb = Math.min(h - 1, Math.ceil(cy + r));
  const hard = r * 0.6;
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d > r) continue;
      const v = d <= hard ? 255 : Math.round(255 * (1 - (d - hard) / (r - hard)));
      const i = y * w + x;
      if (add) {
        if (v > mask[i]) mask[i] = v;
      } else if (255 - v < mask[i]) mask[i] = 255 - v;
    }
  }
}

/** Begrenzungsrechteck aller Pixel über der Schwelle, oder null. */
export function bbox(mask, w, h, thr = 128) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      if (mask[o + x] >= thr) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Maske als Canvas (weiß mit Alpha = Maske). */
export function maskToCanvas(mask, w, h, canvas) {
  const c = canvas && canvas.width === w && canvas.height === h ? canvas : makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let i = 0; i < mask.length; i++) {
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255;
    d[i * 4 + 3] = mask[i];
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Alpha-Kanal eines Canvas als Maske. */
export function alphaOf(canvas) {
  const d = pixels(canvas);
  const m = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3];
  return m;
}

/** Hat das Bild durchsichtige Stellen (freigestelltes Motiv)? */
export function hasTransparency(canvas) {
  const d = pixels(canvas);
  let clear = 0;
  for (let i = 3; i < d.length; i += 16) if (d[i] < 16) clear++;
  return clear > d.length / 16 / 50;
}

function scaled(src, w, h, blur) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  // leichte Unschärfe macht den Vergleich unempfindlich gegen Versatz unter einem Pixel
  if (blur) ctx.filter = `blur(${blur}px)`;
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

/**
 * Sucht, wo ein freigestelltes Motiv (z. B. aus der Samsung-Galerie: „Als Bild speichern“) im Foto liegt.
 * Ergebnis in Foto-Pixeln: Motiv-Pixel (u, v) liegt bei (x + u·s, y + v·s). err = mittlere Farbabweichung (0–255).
 */
export function alignCutout(photo, cut, hintScale) {
  const fw = photo.width, fh = photo.height, cw = cut.width, ch = cut.height;
  if (Math.abs(cw - fw) <= 2 && Math.abs(ch - fh) <= 2) return { x: 0, y: 0, s: fw / cw, err: 0 };
  if (Math.abs(cw / ch - fw / fh) < 0.01 && cw < fw) {
    // gleiches Seitenverhältnis: vermutlich nur verkleinert gespeichert
    const r = matchAt(photo, cut, fw / cw, 0, 0, 1);
    if (r.err < 18) return { x: 0, y: 0, s: fw / cw, err: r.err };
  }
  // Grobsuche bei ~240 px, dann Feinsuche bei ~720 px
  const smax = Math.min(fw / cw, fh / ch) * 1.001;
  const scales = [];
  if (hintScale && hintScale <= smax && Math.abs(hintScale - 1) > 0.01) scales.push(hintScale);
  if (smax >= 1) scales.push(1);
  const smin = Math.max(0.15, Math.min(smax, 1) * 0.15);
  for (let i = 0; i < 40; i++) scales.push(smax * Math.pow(smin / smax, i / 39));
  const L = Math.min(1, 240 / Math.max(fw, fh));
  const P = pixels(scaled(photo, fw * L, fh * L, 0.8));
  const pw = Math.round(fw * L), ph = Math.round(fh * L);
  let best = { err: Infinity };
  for (const s of scales) {
    const tw = Math.round(cw * s * L), th = Math.round(ch * s * L);
    if (tw < 6 || th < 6 || tw > pw || th > ph) continue;
    const pts = samplePoints(scaled(cut, tw, th, 0.8), 600);
    if (pts.length < 60) continue;
    for (let dy = 0; dy <= ph - th; dy++) {
      for (let dx = 0; dx <= pw - tw; dx++) {
        const e = sad(P, pw, pts, dx, dy, best.err);
        if (e < best.err) best = { err: e, s, dx, dy };
      }
    }
    if ((s === 1 || s === hintScale) && best.err < 10) break;
  }
  if (!isFinite(best.err)) return null;
  // Feinsuche: Maßstab ±4 % in 1-%-Schritten, Motiv-Mitte bleibt fest
  const L2 = Math.min(1, 720 / Math.max(fw, fh));
  const P2 = pixels(scaled(photo, fw * L2, fh * L2, 0.6));
  const pw2 = Math.round(fw * L2), ph2 = Math.round(fh * L2);
  const exact = best.s === 1 || best.s === hintScale;
  const mx = (best.dx / L + (cw * best.s) / 2) * L2, my = (best.dy / L + (ch * best.s) / 2) * L2;
  const rad = Math.ceil(L2 / L) + 2;
  let fine = { err: Infinity };
  for (let f = -4; f <= 4; f++) {
    if (exact && f !== 0) continue;
    const s = best.s * (1 + f / 100);
    const tw = Math.round(cw * s * L2), th = Math.round(ch * s * L2);
    if (tw > pw2 || th > ph2) continue;
    const pts = samplePoints(scaled(cut, tw, th, 0.6), 1500);
    if (pts.length < 60) continue;
    const cx = Math.round(mx - tw / 2), cy = Math.round(my - th / 2);
    for (let dy = Math.max(0, cy - rad); dy <= Math.min(ph2 - th, cy + rad); dy++) {
      for (let dx = Math.max(0, cx - rad); dx <= Math.min(pw2 - tw, cx + rad); dx++) {
        const e = sad(P2, pw2, pts, dx, dy, fine.err);
        if (e < fine.err) fine = { err: e, s, dx, dy };
      }
    }
  }
  if (!isFinite(fine.err)) return { x: best.dx / L, y: best.dy / L, s: best.s, err: best.err };
  return { x: fine.dx / L2, y: fine.dy / L2, s: fine.s, err: fine.err };
}

function matchAt(photo, cut, s, x, y, k) {
  const L = Math.min(1, 300 / Math.max(photo.width, photo.height));
  const P = pixels(scaled(photo, photo.width * L, photo.height * L, 0.6));
  const pts = samplePoints(scaled(cut, cut.width * s * L, cut.height * s * L, 0.6), 1500);
  if (pts.length < 60) return { err: Infinity };
  return { err: sad(P, Math.round(photo.width * L), pts, Math.round(x * L), Math.round(y * L), Infinity) * k };
}

// Deckende Pixel des Motivs als [x, y, r, g, b, …], gleichmäßig ausgedünnt
function samplePoints(c, max) {
  const d = pixels(c);
  const w = c.width, h = c.height;
  let opaque = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 235) opaque++;
  const step = Math.max(1, Math.floor(opaque / max));
  const pts = [];
  let k = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (d[i + 3] > 235 && k++ % step === 0) pts.push(x, y, d[i], d[i + 1], d[i + 2]);
    }
  }
  return pts;
}

function sad(P, pw, pts, dx, dy, limit) {
  const n = pts.length / 5;
  const cap = limit * n * 3;
  let e = 0;
  for (let k = 0; k < pts.length; k += 5) {
    const i = ((pts[k + 1] + dy) * pw + pts[k] + dx) * 4;
    e += Math.abs(P[i] - pts[k + 2]) + Math.abs(P[i + 1] - pts[k + 3]) + Math.abs(P[i + 2] - pts[k + 4]);
    if (e > cap) return Infinity;
  }
  return e / (n * 3);
}

/** Bis zu n kräftige, unterschiedliche Farben aus dem Bild. */
export function palette(canvas, n = 6) {
  const c = scaled(canvas, 64, Math.max(1, Math.round(64 * canvas.height / canvas.width)));
  const d = pixels(c);
  const bins = new Map();
  for (let i = 0; i < d.length; i += 4) {
    const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
    const b = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    b.n++;
    b.r += d[i];
    b.g += d[i + 1];
    b.b += d[i + 2];
    bins.set(key, b);
  }
  const list = [...bins.values()].map((b) => {
    const r = b.r / b.n, g = b.g / b.n, bl = b.b / b.n;
    const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
    const sat = mx ? (mx - mn) / mx : 0;
    return { r, g, b: bl, score: b.n * (0.35 + sat) };
  }).sort((a, b) => b.score - a.score);
  const out = [];
  for (const c2 of list) {
    if (out.every((o) => Math.hypot(o.r - c2.r, o.g - c2.g, o.b - c2.b) > 70)) out.push(c2);
    if (out.length >= n) break;
  }
  return out.map((c2) => '#' + [c2.r, c2.g, c2.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''));
}
