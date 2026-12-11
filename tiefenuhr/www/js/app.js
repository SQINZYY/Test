// Tiefenuhr – Oberfläche: Foto wählen, Motiv freistellen, Uhr gestalten, als Live-Hintergrund speichern.
import { FONTS, DATE_FONT, DEFAULTS, loadFonts, drawClock, layout, fitSize } from './clock.js';
import * as M from './mask.js';
import * as Seg from './segment.js';

const A = window.Android || null; // Brücke zur Android-App (MainActivity.Bridge)
const $ = (id) => document.getElementById(id);
const els = {};
for (const id of ['home', 'editor', 'homeStage', 'homeCanvas', 'intro', 'homeEdit', 'homeApply', 'homeNew', 'homeStatus', 'back', 'done',
  'stage', 'preview', 'hint', 'busy', 'zoom', 'fitView', 'otherPhoto', 'brush', 'brushRow', 'refine', 'undo', 'clearMask', 'loadCut',
  'fonts', 'size', 'gap', 'gapRow', 'outline', 'outlineRow', 'swatches', 'opacity', 'date', 'datePosRow', 'shadow', 'centerClock',
  'sheet', 'sheetMsg', 'apply', 'goodlock', 'saveCut', 'closeSheet', 'toast', 'pickPhoto', 'pickCut']) els[id] = $(id);

const st = {
  screen: { w: 1080, h: 2340, is24: true, locale: navigator.language || 'de-DE' },
  photo: null, // { full, work, fw, fh, ww, wh, px }
  view: { k: 1, ox: 0, oy: 0 }, // Foto-Pixel → Bildschirm-Pixel
  raw: null, // Rohmaske (Arbeitsauflösung)
  refined: null,
  maskCanvas: null,
  fg: null, // freigestelltes Motiv (Arbeitsauflösung)
  undo: [],
  s: { ...DEFAULTS },
  tab: 'motiv',
  tool: 'add',
  refine: true,
  palette: [],
  glass: null,
  design: null, // gespeichertes Design { settings, bg, fg }
  pendingCut: null,
  busy: false,
};

// ---------- Hilfen ----------
let toastTimer;
function toast(msg, ms = 2600) {
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), ms);
}
function hint(msg) {
  els.hint.textContent = msg || '';
}
function busy(msg) {
  st.busy = !!msg;
  els.busy.hidden = !msg;
  if (msg) els.busy.querySelector('span').textContent = msg;
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
function call(name, ...args) {
  try {
    return A && A[name] ? A[name](...args) : null;
  } catch (e) {
    return null;
  }
}

function readScreen() {
  const raw = call('screen');
  if (raw) {
    try {
      Object.assign(st.screen, JSON.parse(raw));
    } catch (e) { /* Standardwerte */ }
  } else {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(Math.min(screen.width, screen.height) * dpr);
    const h = Math.round(Math.max(screen.width, screen.height) * dpr);
    if (w >= 600 && h / w > 1.6 && h / w < 2.6) Object.assign(st.screen, { w, h });
  }
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('Bild lässt sich nicht öffnen'));
    img.src = src;
  });
}
async function imageFromFile(file) {
  const url = URL.createObjectURL(file);
  try {
    return await loadImage(url);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}
function toCanvas(img, maxSide, maxPx) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  let k = Math.min(1, maxSide / Math.max(iw, ih), Math.sqrt(maxPx / (iw * ih)));
  const c = M.makeCanvas(iw * k, ih * k);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}
function pickFile(input) {
  return new Promise((res) => {
    input.value = '';
    input.onchange = () => res(input.files && input.files[0] ? input.files[0] : null);
    input.click();
  });
}

// ---------- Foto & Maske ----------
function setPhoto(img, keepView) {
  const full = toCanvas(img, 4096, 16e6);
  const work = toCanvas(full, 4096, 2.4e6);
  st.photo = { full, work, fw: full.width, fh: full.height, ww: work.width, wh: work.height, px: M.pixels(work), origW: img.naturalWidth || img.width };
  st.raw = new Uint8Array(work.width * work.height);
  st.refined = st.raw;
  st.undo = [];
  st.glass = null;
  if (!keepView) fitView();
  st.palette = M.palette(work, 6);
  buildSwatches();
  updateFg();
}

function fitView() {
  const { w, h } = st.screen;
  const p = st.photo;
  const k = Math.max(w / p.fw, h / p.fh);
  st.view = { k, ox: (w - p.fw * k) / 2, oy: (h - p.fh * k) / 2 };
  st.glass = null;
  els.zoom.value = 1;
}
function coverK() {
  return Math.max(st.screen.w / st.photo.fw, st.screen.h / st.photo.fh);
}
function clampView() {
  const { w, h } = st.screen;
  const p = st.photo;
  const v = st.view;
  v.k = Math.min(Math.max(v.k, coverK()), coverK() * 4);
  v.ox = Math.min(0, Math.max(w - p.fw * v.k, v.ox));
  v.oy = Math.min(0, Math.max(h - p.fh * v.k, v.oy));
  st.glass = null;
}
function zoomAt(factor, sx, sy) {
  const v = st.view;
  const k2 = Math.min(Math.max(v.k * factor, coverK()), coverK() * 4);
  const f = k2 / v.k;
  v.ox = sx - (sx - v.ox) * f;
  v.oy = sy - (sy - v.oy) * f;
  v.k = k2;
  clampView();
  els.zoom.value = (v.k / coverK()).toFixed(2);
}

function pushUndo() {
  st.undo.push(st.raw.slice());
  if (st.undo.length > 12) st.undo.shift();
}

/** Rohmaske → (verfeinerte) Maske → freigestelltes Motiv */
function updateFg() {
  const p = st.photo;
  if (!p) return;
  let any = false;
  for (let i = 0; i < st.raw.length; i += 7) if (st.raw[i]) { any = true; break; }
  st.refined = any && st.refine ? M.guidedRefine(p.px, st.raw, p.ww, p.wh) : st.raw;
  st.maskCanvas = M.maskToCanvas(st.refined, p.ww, p.wh, st.maskCanvas);
  composeFg();
}
function composeFg() {
  const p = st.photo;
  if (!st.fg || st.fg.width !== p.ww || st.fg.height !== p.wh) st.fg = M.makeCanvas(p.ww, p.wh);
  const ctx = st.fg.getContext('2d');
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(p.work, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(st.maskCanvas, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  render();
}
function hasMask() {
  if (!st.refined) return false;
  for (let i = 0; i < st.refined.length; i += 5) if (st.refined[i] > 128) return true;
  return false;
}

// Float-Maske (beliebige Größe) in einen Bereich der Arbeitsmaske übertragen
function floatToMask(r, rect) {
  const p = st.photo;
  const src = M.makeCanvas(r.w, r.h);
  const sctx = src.getContext('2d');
  const img = sctx.createImageData(r.w, r.h);
  for (let i = 0; i < r.data.length; i++) {
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
    img.data[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, r.data[i])) * 255);
  }
  sctx.putImageData(img, 0, 0);
  const dst = M.makeCanvas(p.ww, p.wh);
  const dctx = dst.getContext('2d');
  dctx.imageSmoothingQuality = 'high';
  dctx.drawImage(src, rect.x, rect.y, rect.w, rect.h);
  return M.alphaOf(dst);
}

/** Motiv an der Stelle (u, v) in Arbeits-Pixeln erkennen und hinzufügen/entfernen. */
async function tapSegment(u, v, add) {
  if (st.busy) return;
  const p = st.photo;
  busy(Seg.ready() ? 'Motiv wird erkannt …' : 'Erkennung wird geladen …');
  await nextFrame();
  try {
    const r1 = await Seg.segmentAt(p.work, u / p.ww, v / p.wh);
    busy('Motiv wird erkannt …');
    let m = floatToMask(r1, { x: 0, y: 0, w: p.ww, h: p.wh });
    // Zweiter Durchgang auf einem Ausschnitt um das Motiv (feinere Kanten)
    const bb = M.bbox(m, p.ww, p.wh, 128);
    if (bb && bb.w * bb.h < 0.55 * p.ww * p.wh && bb.w > 8 && bb.h > 8) {
      const pad = 0.15 * Math.max(bb.w, bb.h);
      const x0 = Math.max(0, Math.floor(bb.x - pad)), y0 = Math.max(0, Math.floor(bb.y - pad));
      const x1 = Math.min(p.ww, Math.ceil(bb.x + bb.w + pad)), y1 = Math.min(p.wh, Math.ceil(bb.y + bb.h + pad));
      const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      if (u >= x0 && u < x1 && v >= y0 && v < y1) {
        const sc = p.fw / p.ww;
        const lim = Math.min(1024 / Math.max(rect.w * sc, rect.h * sc), 1);
        const crop = M.makeCanvas(rect.w * sc * lim, rect.h * sc * lim);
        const cctx = crop.getContext('2d');
        cctx.imageSmoothingQuality = 'high';
        cctx.drawImage(p.full, rect.x * sc, rect.y * sc, rect.w * sc, rect.h * sc, 0, 0, crop.width, crop.height);
        const r2 = await Seg.segmentAt(crop, (u - x0) / rect.w, (v - y0) / rect.h);
        const m2 = floatToMask(r2, rect);
        let inter = 0, uni = 0;
        for (let i = 0; i < m.length; i += 3) {
          const a = m[i] > 127, b = m2[i] > 127;
          if (a && b) inter++;
          if (a || b) uni++;
        }
        if (uni && inter / uni > 0.45) m = m2;
      }
    }
    const first = !hasMask();
    pushUndo();
    if (add) for (let i = 0; i < m.length; i++) { if (m[i] > st.raw[i]) st.raw[i] = m[i]; }
    else for (let i = 0; i < m.length; i++) { const keep = 255 - m[i]; if (keep < st.raw[i]) st.raw[i] = keep; }
    updateFg();
    if (first) autoArrange();
    hint(add ? 'Weitere Teile antippen, um sie dazuzunehmen' : '');
  } catch (e) {
    console.error(e);
    toast('Erkennung fehlgeschlagen: ' + (e && e.message ? e.message : e));
  } finally {
    busy(false);
  }
}

/** Freigestelltes Motiv (z. B. aus der Samsung-Galerie) aufs Foto legen. */
async function importCutout(img) {
  const p = st.photo;
  const cut = toCanvas(img, 4096, 16e6);
  if (!M.hasTransparency(cut)) {
    toast('Dieses Bild hat keinen durchsichtigen Hintergrund – bitte das freigestellte Motiv wählen.');
    return;
  }
  busy('Motiv wird eingepasst …');
  await nextFrame();
  try {
    // Lage im Foto suchen. Samsung speichert das Motiv meist in Originalgröße, aber zugeschnitten.
    const hs = (p.fw / p.origW) / (cut.width / (img.naturalWidth || img.width));
    const pos = M.alignCutout(p.full, cut, hs);
    if (!pos || pos.err > 28) {
      toast('Das Motiv passt nicht zu diesem Foto. Bitte dasselbe Foto in der Samsung-Galerie freistellen.', 4200);
      return;
    }
    const f = p.ww / p.fw;
    const dst = M.makeCanvas(p.ww, p.wh);
    const ctx = dst.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cut, pos.x * f, pos.y * f, cut.width * pos.s * f, cut.height * pos.s * f);
    pushUndo();
    st.raw = M.alphaOf(dst);
    const was = st.refine;
    st.refine = false; // Samsung-Kanten sind schon sauber
    els.refine.checked = false;
    updateFg();
    autoArrange();
    if (was) toast('Motiv übernommen. „Kanten verfeinern“ ist dafür ausgeschaltet.');
    else toast('Motiv übernommen');
    setTab('uhr');
  } finally {
    busy(false);
  }
}

function autoArrange() {
  if (!hasMask()) return;
  if (!st.clockTouched) autoPlace();
  if (!st.colorTouched) autoColor();
  syncClockControls();
  render();
}

// ---------- Darstellung ----------
function glassSource() {
  if (st.glass) return st.glass;
  const { w, h } = st.screen;
  const f = 10;
  const c = M.makeCanvas(w / f, h / f);
  const ctx = c.getContext('2d');
  const { k, ox, oy } = st.view;
  ctx.setTransform(k / f, 0, 0, k / f, ox / f, oy / f);
  ctx.drawImage(st.photo.work, 0, 0, st.photo.fw, st.photo.fh);
  const b = M.makeCanvas(c.width, c.height);
  const bctx = b.getContext('2d');
  bctx.filter = `blur(${(0.02 * w) / f}px)`;
  // Ränder auffüllen, damit der Weichzeichner keine dunklen Kanten macht
  bctx.drawImage(c, -2, -2, c.width + 4, c.height + 4);
  st.glass = b;
  return b;
}

function sizeCanvas(canvas, box) {
  const { w, h } = st.screen;
  const bw = box.clientWidth - 8, bh = box.clientHeight - 12;
  let cssH = Math.max(120, bh);
  let cssW = cssH * w / h;
  if (cssW > bw) {
    cssW = bw;
    cssH = cssW * h / w;
  }
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const pw = Math.min(w, Math.round(cssW * dpr));
  if (canvas.width !== pw) {
    canvas.width = pw;
    canvas.height = Math.round(pw * h / w);
  }
  canvas.style.width = cssW + 'px';
  canvas.style.height = cssH + 'px';
}

function render() {
  if (els.editor.hidden || !st.photo) return;
  const c = els.preview;
  const ctx = c.getContext('2d');
  const { w: W, h: H, is24, locale } = st.screen;
  const sc = c.width / W;
  const { k, ox, oy } = st.view;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(sc * k, 0, 0, sc * k, sc * ox, sc * oy);
  ctx.drawImage(st.photo.work, 0, 0, st.photo.fw, st.photo.fh);
  const now = new Date();
  if (st.tab === 'motiv') {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.globalAlpha = 0.45;
  }
  ctx.setTransform(sc, 0, 0, sc, 0, 0);
  const L = drawClock(ctx, st.s, W, H, now, is24, glassSource(), locale);
  ctx.globalAlpha = 1;
  if (st.fg) {
    ctx.setTransform(sc * k, 0, 0, sc * k, sc * ox, sc * oy);
    ctx.drawImage(st.fg, 0, 0, st.photo.fw, st.photo.fh);
  }
  if (st.tab === 'uhr') {
    ctx.setTransform(sc, 0, 0, sc, 0, 0);
    const pad = 0.02 * W;
    ctx.setLineDash([12, 10]);
    ctx.lineWidth = 2 / sc;
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.strokeRect(L.box.x - pad, L.box.y - pad, L.box.w + 2 * pad, L.box.h + 2 * pad);
    ctx.setLineDash([]);
  }
  if (st.tab === 'motiv' && st.tool !== 'add' && st.tool !== 'sub' && st.cursor) {
    ctx.setTransform(sc, 0, 0, sc, 0, 0);
    ctx.beginPath();
    ctx.arc(st.cursor.x, st.cursor.y, st.brushPx(), 0, Math.PI * 2);
    ctx.lineWidth = 2 / sc;
    ctx.strokeStyle = st.tool === 'paint' ? 'rgba(255,79,134,0.9)' : 'rgba(255,255,255,0.9)';
    ctx.stroke();
  }
}
st.brushPx = () => parseFloat(els.brush.value) * st.screen.w;

// ---------- Gesten in der Vorschau ----------
const ptrs = new Map();
let gest = null;
function toScreen(e) {
  const r = els.preview.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width * st.screen.w, y: (e.clientY - r.top) / r.height * st.screen.h };
}
function toWork(pt) {
  const { k, ox, oy } = st.view;
  const p = st.photo;
  return { x: (pt.x - ox) / k * (p.ww / p.fw), y: (pt.y - oy) / k * (p.wh / p.fh) };
}
function pinchInfo() {
  const [a, b] = [...ptrs.values()];
  return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
}
els.preview.addEventListener('pointerdown', (e) => {
  if (!st.photo || st.busy) return;
  els.preview.setPointerCapture(e.pointerId);
  const pt = toScreen(e);
  ptrs.set(e.pointerId, pt);
  if (ptrs.size === 1) {
    gest = { type: 'one', start: pt, last: pt, moved: false, s0: { ...st.s } };
    if (st.tab === 'motiv' && (st.tool === 'paint' || st.tool === 'erase')) {
      pushUndo();
      gest.paint = true;
      paintTo(pt, pt);
    }
  } else if (ptrs.size === 2) {
    if (gest && gest.paint) endPaint();
    gest = { type: 'two', p0: pinchInfo(), size0: st.s.size, k0: st.view.k };
  }
});
els.preview.addEventListener('pointermove', (e) => {
  if (!ptrs.has(e.pointerId)) {
    if (st.tab === 'motiv' && st.photo) {
      st.cursor = toScreen(e);
      if (st.tool === 'paint' || st.tool === 'erase') render();
    }
    return;
  }
  const pt = toScreen(e);
  ptrs.set(e.pointerId, pt);
  st.cursor = pt;
  if (!gest) return;
  if (gest.type === 'one') {
    const dx = pt.x - gest.last.x, dy = pt.y - gest.last.y;
    if (Math.hypot(pt.x - gest.start.x, pt.y - gest.start.y) > 0.012 * st.screen.w) gest.moved = true;
    if (gest.paint) paintTo(gest.last, pt);
    else if (st.tab === 'bild') {
      st.view.ox += dx;
      st.view.oy += dy;
      clampView();
    } else if (st.tab === 'uhr') {
      st.clockTouched = true;
      st.s.x = Math.min(1, Math.max(0, st.s.x + dx / st.screen.w));
      st.s.y = Math.min(1, Math.max(0, st.s.y + dy / st.screen.h));
    }
    gest.last = pt;
    render();
  } else if (gest.type === 'two' && ptrs.size === 2) {
    const p = pinchInfo();
    const f = p.d / Math.max(1, gest.p0.d);
    if (st.tab === 'bild') {
      zoomAt(gest.k0 * f / st.view.k, p.cx, p.cy);
    } else if (st.tab === 'uhr') {
      st.s.size = Math.min(0.9, Math.max(0.08, gest.size0 * f));
      els.size.value = st.s.size;
    }
    render();
  }
});
function pointerEnd(e) {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (!gest) return;
  if (gest.type === 'one' && ptrs.size === 0) {
    if (gest.paint) endPaint();
    else if (!gest.moved && st.tab === 'motiv' && (st.tool === 'add' || st.tool === 'sub')) {
      const w = toWork(gest.start);
      const p = st.photo;
      if (w.x >= 0 && w.y >= 0 && w.x < p.ww && w.y < p.wh) tapSegment(w.x, w.y, st.tool === 'add');
    }
    gest = null;
  } else if (ptrs.size === 0) gest = null;
  else if (ptrs.size === 1) gest = null; // nach dem Zoomen nicht weiterziehen
  if (st.tab === 'uhr') syncClockControls();
}
els.preview.addEventListener('pointerup', pointerEnd);
els.preview.addEventListener('pointercancel', pointerEnd);
els.preview.addEventListener('pointerleave', () => {
  if (!ptrs.size) {
    st.cursor = null;
    render();
  }
});
els.preview.addEventListener('wheel', (e) => {
  if (!st.photo) return;
  e.preventDefault();
  const f = Math.exp(-e.deltaY * 0.0015);
  if (st.tab === 'bild') {
    const pt = toScreen(e);
    zoomAt(f, pt.x, pt.y);
  } else if (st.tab === 'uhr') {
    st.s.size = Math.min(0.9, Math.max(0.08, st.s.size * f));
    els.size.value = st.s.size;
  }
  render();
}, { passive: false });

function paintTo(a, b) {
  const p = st.photo;
  const wa = toWork(a), wb = toWork(b);
  const r = st.brushPx() / st.view.k * (p.ww / p.fw);
  M.brushLine(st.raw, p.ww, p.wh, wa.x, wa.y, wb.x, wb.y, r, st.tool === 'paint');
  // Schnelle Anzeige direkt auf der Masken-Ebene, verfeinert wird am Ende des Strichs
  const ctx = st.maskCanvas.getContext('2d');
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = r * 1.6;
  ctx.strokeStyle = '#fff';
  ctx.globalCompositeOperation = st.tool === 'paint' ? 'source-over' : 'destination-out';
  ctx.beginPath();
  ctx.moveTo(wa.x, wa.y);
  ctx.lineTo(wb.x + 0.01, wb.y);
  ctx.stroke();
  ctx.restore();
  composeFg();
}
function endPaint() {
  gest.paint = false;
  busy('Kanten werden verfeinert …');
  setTimeout(() => {
    updateFg();
    busy(false);
  }, 20);
}

// ---------- Tabs & Bedienelemente ----------
function setTab(tab) {
  st.tab = tab;
  for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === tab);
  for (const t of ['bild', 'motiv', 'uhr']) $('panel-' + t).hidden = t !== tab;
  if (tab === 'motiv') {
    hint(hasMask() ? toolHint() : 'Tippe auf das Motiv, das vor der Uhr stehen soll');
    Seg.init().catch(() => toast('Die Motiv-Erkennung konnte nicht geladen werden – Pinsel geht trotzdem.'));
  } else if (tab === 'uhr') hint('Uhr ziehen · zwei Finger: Größe');
  else hint('Ziehen: verschieben · zwei Finger: zoomen');
  if (tab === 'uhr') syncClockControls();
  render();
}
function toolHint() {
  return {
    add: 'Antippen nimmt weitere Teile dazu',
    sub: 'Antippen entfernt Teile vom Motiv',
    paint: 'Übers Motiv malen, um Stellen dazuzunehmen',
    erase: 'Über Stellen malen, die weg sollen',
  }[st.tool];
}
for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => setTab(b.dataset.tab);
for (const b of document.querySelectorAll('#tools button')) {
  b.onclick = () => {
    st.tool = b.dataset.tool;
    syncTools();
    hint(toolHint());
    render();
  };
}
function syncTools() {
  for (const b of document.querySelectorAll('#tools button')) b.classList.toggle('on', b.dataset.tool === st.tool);
  els.brushRow.hidden = !(st.tool === 'paint' || st.tool === 'erase');
}
els.brush.oninput = () => render();
els.refine.onchange = () => {
  st.refine = els.refine.checked;
  busy('Kanten werden berechnet …');
  setTimeout(() => {
    updateFg();
    busy(false);
  }, 20);
};
els.undo.onclick = () => {
  if (!st.undo.length) return toast('Nichts mehr rückgängig zu machen');
  st.raw = st.undo.pop();
  updateFg();
};
els.clearMask.onclick = () => {
  pushUndo();
  st.raw = new Uint8Array(st.raw.length);
  updateFg();
  hint('Tippe auf das Motiv, das vor der Uhr stehen soll');
};
els.loadCut.onclick = async () => {
  const f = await pickFile(els.pickCut);
  if (!f) return;
  try {
    await importCutout(await imageFromFile(f));
  } catch (e) {
    toast(e.message);
  }
};

els.zoom.oninput = () => {
  const { w, h } = st.screen;
  zoomAt(coverK() * parseFloat(els.zoom.value) / st.view.k, w / 2, h / 2);
  render();
};
els.fitView.onclick = () => {
  fitView();
  render();
};
els.otherPhoto.onclick = () => choosePhoto(true);

// Uhr
function buildFonts() {
  els.fonts.innerHTML = '';
  for (const [key, f] of Object.entries(FONTS)) {
    const b = document.createElement('button');
    b.dataset.font = key;
    b.innerHTML = `<span style="font-family:tu-${key}">08</span><span>${f.name}</span>`;
    b.onclick = () => {
      const c = els.preview.getContext('2d');
      st.s.font = key;
      st.s.gap = f.gap;
      st.s.size = fitSize(c, { ...st.s, size: f.size * (st.s.style === 'line' ? 0.6 : 1) }, st.screen.w, st.screen.h);
      syncClockControls();
      render();
    };
    els.fonts.appendChild(b);
  }
}
function buildSwatches() {
  els.swatches.innerHTML = '';
  const colors = ['#ffffff', '#111318', ...st.palette.filter((c) => c !== '#ffffff')].slice(0, 9);
  for (const col of colors) {
    const b = document.createElement('button');
    b.style.background = col;
    b.dataset.color = col;
    b.title = col;
    b.onclick = () => {
      st.colorTouched = true;
      st.s.color = col;
      syncClockControls();
      render();
    };
    els.swatches.appendChild(b);
  }
  const lab = document.createElement('label');
  lab.title = 'Eigene Farbe';
  const inp = document.createElement('input');
  inp.type = 'color';
  inp.oninput = () => {
    st.colorTouched = true;
    st.s.color = inp.value;
    syncClockControls();
    render();
  };
  lab.appendChild(inp);
  els.swatches.appendChild(lab);
}
for (const group of document.querySelectorAll('[data-set]')) {
  for (const b of group.querySelectorAll('button')) {
    b.onclick = () => {
      const key = group.dataset.set;
      const before = st.s[key];
      st.s[key] = b.dataset.v;
      if (key === 'style' && before !== b.dataset.v) {
        const c = els.preview.getContext('2d');
        const f = FONTS[st.s.font];
        st.s.size = fitSize(c, { ...st.s, size: b.dataset.v === 'line' ? f.size * 0.6 : f.size }, st.screen.w, st.screen.h);
      }
      syncClockControls();
      render();
    };
  }
}
for (const [id, key] of [['size', 'size'], ['gap', 'gap'], ['outline', 'outline'], ['opacity', 'opacity']]) {
  els[id].oninput = () => {
    st.s[key] = parseFloat(els[id].value);
    render();
  };
}
els.date.onchange = () => {
  st.s.date = els.date.checked;
  syncClockControls();
  render();
};
els.shadow.onchange = () => {
  st.s.shadow = els.shadow.checked;
  render();
};
els.centerClock.onclick = () => {
  st.clockTouched = true;
  st.s.x = 0.5;
  render();
};
function syncClockControls() {
  const s = st.s;
  for (const group of document.querySelectorAll('[data-set]')) {
    for (const b of group.querySelectorAll('button')) b.classList.toggle('on', s[group.dataset.set] === b.dataset.v);
  }
  for (const b of els.fonts.querySelectorAll('button')) b.classList.toggle('on', b.dataset.font === s.font);
  for (const b of els.swatches.querySelectorAll('button')) b.classList.toggle('on', b.dataset.color === s.color);
  els.size.value = s.size;
  els.gap.value = s.gap;
  els.outline.value = s.outline;
  els.opacity.value = s.opacity;
  els.date.checked = s.date;
  els.shadow.checked = s.shadow;
  els.gapRow.hidden = s.style !== 'stack';
  els.outlineRow.hidden = s.fill !== 'outline';
  els.datePosRow.hidden = !s.date;
}

// Rasterpunkte im Ziffernblock der Uhr (Bildschirm-Pixel) → Arbeits-Pixel-Index
function clockSamples(s) {
  const c = els.preview.getContext('2d');
  const L = layout(c, s, st.screen.w, st.screen.h, new Date(2026, 0, 1, 20, 48), true);
  const p = st.photo;
  const { k, ox, oy } = st.view;
  const out = [];
  for (let j = 0; j < 20; j++) {
    for (let i = 0; i < 20; i++) {
      const sx = L.cx - L.width / 2 + (i + 0.5) / 20 * L.width;
      const sy = L.top + (j + 0.5) / 20 * L.blockH;
      const u = Math.floor((sx - ox) / k * (p.ww / p.fw)), v = Math.floor((sy - oy) / k * (p.wh / p.fh));
      if (u >= 0 && v >= 0 && u < p.ww && v < p.wh) out.push(v * p.ww + u);
    }
  }
  out.box = L.box;
  return out;
}

/** Farbe mit gutem Kontrast zum Hintergrund hinter der Uhr wählen (das Motiv zählt nicht mit). */
function autoColor() {
  const p = st.photo;
  let sum = 0, n = 0;
  for (const i of clockSamples(st.s)) {
    if (st.refined && st.refined[i] > 127) continue;
    sum += (0.299 * p.px[i * 4] + 0.587 * p.px[i * 4 + 1] + 0.114 * p.px[i * 4 + 2]) / 255;
    n++;
  }
  if (n) st.s.color = sum / n > 0.6 ? '#111318' : '#ffffff';
}

/** Uhr senkrecht so setzen, dass das Motiv etwa ein Viertel der Ziffern verdeckt (wie beim iPhone). */
function autoPlace() {
  const H = st.screen.h;
  let best = null;
  for (let y = 0.1; y <= 0.7; y += 0.01) {
    const pts = clockSamples({ ...st.s, y });
    // ganz sichtbar, nicht unter der Statusleiste
    if (!pts.length || pts.box.y < 0.06 * H || pts.box.y + pts.box.h > 0.94 * H) continue;
    let hit = 0;
    for (const i of pts) if (st.refined[i] > 127) hit++;
    const cov = hit / pts.length;
    const score = Math.abs(cov - 0.25) + 0.25 * Math.abs(y - 0.3);
    if (!best || score < best.score) best = { y, score, cov };
  }
  if (best && best.cov < 0.6) st.s.y = Math.round(best.y * 100) / 100;
  else if (best) toast('Das Motiv verdeckt die Uhr stark – Uhr kleiner machen oder das Bild verschieben.', 4000);
}

// ---------- Ablauf ----------
function show(screenId) {
  els.home.hidden = screenId !== 'home';
  els.editor.hidden = screenId !== 'editor';
  if (screenId === 'editor') {
    requestAnimationFrame(() => {
      sizeCanvas(els.preview, els.stage);
      render();
    });
  } else renderHome();
}

async function choosePhoto(keepClock) {
  const f = await pickFile(els.pickPhoto);
  if (!f) return;
  try {
    const img = await imageFromFile(f);
    openEditorWith(img, keepClock);
  } catch (e) {
    toast(e.message);
  }
}

function openEditorWith(img, keepClock) {
  if (!keepClock) {
    st.s = { ...DEFAULTS };
    st.clockTouched = false;
    st.colorTouched = false;
  }
  st.refine = true;
  els.refine.checked = true;
  setPhoto(img);
  if (!keepClock) autoColor();
  syncTools();
  syncClockControls();
  show('editor');
  setTab('motiv');
  if (st.pendingCut) {
    const cut = st.pendingCut;
    st.pendingCut = null;
    setTimeout(() => importCutout(cut), 50);
  }
}

/** Gespeichertes Design wieder zum Bearbeiten öffnen. */
async function editDesign() {
  const d = st.design;
  if (!d) return;
  busy('Wird geöffnet …');
  try {
    st.s = { ...DEFAULTS, ...d.settings };
    st.clockTouched = true;
    st.colorTouched = true;
    setPhoto(d.bg);
    if (d.fg && d.settings.fg) {
      const p = st.photo;
      const r = d.settings.fg;
      const sx = p.ww / d.bg.width, sy = p.wh / d.bg.height;
      const c = M.makeCanvas(p.ww, p.wh);
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(d.fg, r.x * sx, r.y * sy, r.w * sx, r.h * sy);
      st.raw = M.alphaOf(c);
      st.refine = false;
      els.refine.checked = false;
      updateFg();
    }
    syncTools();
    syncClockControls();
    show('editor');
    setTab('uhr');
  } finally {
    busy(false);
  }
}

function canvasB64(c, type, q) {
  return c.toDataURL(type, q).split(',')[1];
}

/** Bildschirmgroße Bilder erzeugen und an die App übergeben. */
async function finish() {
  if (!st.photo || st.busy) return;
  busy('Wird gespeichert …');
  await nextFrame();
  try {
    const { w: W, h: H } = st.screen;
    const { k, ox, oy } = st.view;
    const p = st.photo;
    const bg = M.makeCanvas(W, H);
    const bctx = bg.getContext('2d');
    bctx.imageSmoothingQuality = 'high';
    bctx.setTransform(k, 0, 0, k, ox, oy);
    bctx.drawImage(p.full, 0, 0);
    let fg = null, rect = null;
    const bb = M.bbox(st.refined, p.ww, p.wh, 1);
    if (bb) {
      const x0 = Math.max(0, Math.floor(ox + bb.x * (p.fw / p.ww) * k) - 2);
      const y0 = Math.max(0, Math.floor(oy + bb.y * (p.fh / p.wh) * k) - 2);
      const x1 = Math.min(W, Math.ceil(ox + (bb.x + bb.w) * (p.fw / p.ww) * k) + 2);
      const y1 = Math.min(H, Math.ceil(oy + (bb.y + bb.h) * (p.fh / p.wh) * k) + 2);
      if (x1 > x0 && y1 > y0) {
        rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        fg = M.makeCanvas(rect.w, rect.h);
        const fctx = fg.getContext('2d');
        fctx.imageSmoothingQuality = 'high';
        fctx.drawImage(bg, -rect.x, -rect.y);
        fctx.globalCompositeOperation = 'destination-in';
        fctx.setTransform(k, 0, 0, k, ox - rect.x, oy - rect.y);
        fctx.drawImage(st.maskCanvas, 0, 0, p.fw, p.fh);
      }
    }
    const settings = { ...st.s, v: 1, fontFile: FONTS[st.s.font].file, dateFont: DATE_FONT, screenW: W, screenH: H, fg: rect };
    const bgB64 = canvasB64(bg, 'image/jpeg', 0.93);
    const fgB64 = fg ? canvasB64(fg, 'image/png') : '';
    let ok = true;
    if (A) ok = call('saveDesign', bgB64, fgB64, JSON.stringify(settings)) === 'ok';
    if (!ok) {
      toast('Speichern hat nicht geklappt. Ist der Speicher voll?');
      return;
    }
    st.design = { settings, bg, fg };
    st.lastFg = fg;
    openSheet();
  } finally {
    busy(false);
  }
}

function openSheet() {
  const active = call('isActive') === 'true';
  els.sheetMsg.textContent = active
    ? 'Tiefenuhr ist schon dein Hintergrund – die Änderungen sind übernommen.'
    : 'Jetzt nur noch als Hintergrund festlegen.';
  els.apply.textContent = active ? 'Erneut als Hintergrund festlegen' : 'Als Hintergrund festlegen';
  els.saveCut.hidden = !st.design || !st.design.fg;
  els.sheet.hidden = false;
}
function applyWallpaper() {
  const r = call('applyWallpaper');
  if (!A) toast('Das geht nur in der Android-App.');
  else if (r !== 'ok') toast('Die Hintergrund-Auswahl ließ sich nicht öffnen. Einstellungen → Hintergrund → Live-Hintergründe → Tiefenuhr.', 5000);
}
els.apply.onclick = applyWallpaper;
els.homeApply.onclick = applyWallpaper;
els.closeSheet.onclick = () => {
  els.sheet.hidden = true;
  show('home');
};
els.goodlock.onclick = () => {
  const r = call('openGoodLock');
  if (!A) toast('Good Lock gibt es im Galaxy Store von Samsung.');
  else if (r === 'error') toast('Good Lock findest du im Galaxy Store.');
};
els.saveCut.onclick = () => {
  const fg = st.design && st.design.fg;
  if (!fg) return;
  if (!A) {
    const a = document.createElement('a');
    a.href = fg.toDataURL('image/png');
    a.download = 'Tiefenuhr-Motiv.png';
    a.click();
    return;
  }
  const r = call('saveImage', canvasB64(fg, 'image/png'), 'Tiefenuhr-Motiv-' + Date.now() + '.png', 'image/png');
  toast(r === 'ok' ? 'In der Galerie gespeichert (Bilder › Tiefenuhr)' : r === 'permission' ? 'Bitte Speichern erlauben und nochmal tippen' : 'Speichern fehlgeschlagen');
};

els.homeNew.onclick = () => choosePhoto(false);
els.homeEdit.onclick = editDesign;
els.done.onclick = finish;
els.back.onclick = () => back();
function back() {
  if (!els.sheet.hidden) {
    els.sheet.hidden = true;
    show('home');
    return true;
  }
  if (!els.editor.hidden) {
    show('home');
    return true;
  }
  return false;
}

// ---------- Startseite ----------
async function loadDesign() {
  const raw = call('loadDesign');
  if (!raw) return;
  try {
    const d = JSON.parse(raw);
    if (!d.exists) return;
    const t = Date.now();
    const bg = await loadImage('/design/bg.jpg?t=' + t);
    const fg = d.settings.fg ? await loadImage('/design/fg.png?t=' + t).catch(() => null) : null;
    st.design = { settings: d.settings, bg, fg };
  } catch (e) {
    console.warn('Design nicht lesbar', e);
  }
}

function renderHome() {
  const d = st.design;
  els.homeStage.hidden = !d;
  els.intro.hidden = !!d;
  els.homeEdit.hidden = !d;
  els.homeApply.hidden = !d;
  els.homeNew.textContent = d ? 'Neues Foto' : 'Foto wählen';
  els.homeNew.className = d ? 'secondary' : 'primary';
  const active = call('isActive') === 'true';
  els.homeStatus.textContent = d ? (active ? 'Ist als Live-Hintergrund aktiv ✓' : 'Noch nicht als Hintergrund festgelegt') : '';
  if (!d) return;
  requestAnimationFrame(() => {
    const s = d.settings;
    st.screenOfDesign = { w: s.screenW, h: s.screenH };
    const prev = st.screen;
    st.screen = { ...prev, w: s.screenW || prev.w, h: s.screenH || prev.h };
    sizeCanvas(els.homeCanvas, els.homeStage);
    drawDesign(els.homeCanvas, d);
    st.screen = prev;
  });
}

function drawDesign(canvas, d) {
  const s = d.settings;
  const W = s.screenW, H = s.screenH;
  const ctx = canvas.getContext('2d');
  const sc = canvas.width / W;
  ctx.setTransform(sc, 0, 0, sc, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(d.bg, 0, 0, W, H);
  let glass = null;
  if (s.fill === 'glass') {
    const c = M.makeCanvas(W / 10, H / 10);
    const g = c.getContext('2d');
    g.filter = `blur(${(0.02 * W) / 10}px)`;
    g.drawImage(d.bg, -2, -2, c.width + 4, c.height + 4);
    glass = c;
  }
  drawClock(ctx, s, W, H, new Date(), st.screen.is24, glass, st.screen.locale);
  if (d.fg && s.fg) ctx.drawImage(d.fg, s.fg.x, s.fg.y, s.fg.w, s.fg.h);
}

// ---------- Geteilte Bilder (Android „Teilen“) ----------
async function openShared() {
  const raw = call('shared');
  if (!raw) return;
  try {
    const items = JSON.parse(raw).items || [];
    const item = items.find((i) => !i.type || i.type.startsWith('image')) || items[0];
    if (!item) return;
    const img = await loadImage(item.url);
    const probe = toCanvas(img, 512, 4e5);
    if (M.hasTransparency(probe)) {
      if (st.photo && !els.editor.hidden) {
        setTab('motiv');
        await importCutout(img);
      } else {
        st.pendingCut = img;
        toast('Freigestelltes Motiv erhalten – jetzt das Originalfoto wählen.', 4000);
        choosePhoto(false);
      }
    } else {
      openEditorWith(img, false);
    }
  } catch (e) {
    toast('Bild ließ sich nicht öffnen');
  }
}

window.Tiefenuhr = { back, openShared, refresh: () => renderHome() };

// Uhr in den Vorschauen aktuell halten
let lastMinute = -1;
setInterval(() => {
  const m = new Date().getMinutes();
  if (m === lastMinute) return;
  lastMinute = m;
  if (!els.editor.hidden) render();
  else if (st.design) renderHome();
}, 5000);
window.addEventListener('resize', () => {
  if (!els.editor.hidden) {
    sizeCanvas(els.preview, els.stage);
    render();
  } else renderHome();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && els.editor.hidden) renderHome();
});

// ---------- Start ----------
(async function start() {
  readScreen();
  buildFonts();
  buildSwatches();
  await loadFonts('fonts/');
  await loadDesign();
  show('home');
  openShared();
})();
