// Uhr zeichnen – dieselben Regeln wie android/java/de/tiefenuhr/app/Scene.java.
// Alle Maße hängen nur an der Bildschirmgröße (W × H), damit Vorschau und Live-Hintergrund gleich aussehen.

export const FONTS = {
  sixcaps: { file: 'SixCaps.ttf', name: 'Schmal', size: 0.5, gap: 0.05 },
  bebas: { file: 'BebasNeue-Regular.ttf', name: 'Kräftig', size: 0.42, gap: 0.06 },
  anton: { file: 'Anton-Regular.ttf', name: 'Fett', size: 0.36, gap: 0.06 },
  fein: { file: 'BarlowCondensed-ExtraLight.ttf', name: 'Fein', size: 0.4, gap: 0.06 },
  serif: { file: 'DMSerifDisplay-Regular.ttf', name: 'Klassisch', size: 0.34, gap: 0.08 },
  retro: { file: 'Monoton-Regular.ttf', name: 'Retro', size: 0.26, gap: 0.1 },
  rund: { file: 'RubikMonoOne-Regular.ttf', name: 'Rund', size: 0.2, gap: 0.1 },
};
export const DATE_FONT = 'Barlow-Medium.ttf';

export const DEFAULTS = {
  style: 'stack', // stack = Stunden über Minuten, line = eine Zeile
  font: 'sixcaps',
  size: 0.5, // Schriftgröße / Bildschirmbreite
  x: 0.5, // Mitte der Uhr, relativ zum Bildschirm
  y: 0.3,
  gap: 0.05, // Zeilenabstand / Schriftgröße
  fill: 'solid', // solid | outline | glass
  color: '#ffffff',
  opacity: 1,
  outline: 0.03, // Konturstärke / Schriftgröße
  shadow: false,
  date: true,
  datePos: 'above', // above | below
  showOn: 'both', // both | lock | home
};

const family = (key) => 'tu-' + key;
const DATE_FAMILY = 'tu-date';

let fontsReady = null;
/** Lädt alle Schriften einmal (FontFace-API). */
export function loadFonts(base = 'fonts/') {
  if (fontsReady) return fontsReady;
  const faces = Object.entries(FONTS).map(([k, f]) => new FontFace(family(k), `url(${base}${f.file})`));
  faces.push(new FontFace(DATE_FAMILY, `url(${base}${DATE_FONT})`));
  fontsReady = Promise.all(faces.map((f) => f.load().then((ff) => document.fonts.add(ff)).catch(() => null)));
  return fontsReady;
}

/** Zeilen der Uhrzeit. Gestapelt immer zweistellig („08“ über „14“). */
export function timeLines(now, style, is24) {
  let h = now.getHours();
  if (!is24) h = h % 12 || 12;
  const mm = String(now.getMinutes()).padStart(2, '0');
  if (style === 'stack') return [String(h).padStart(2, '0'), mm];
  return [(is24 ? String(h).padStart(2, '0') : String(h)) + ':' + mm];
}

export function dateText(now, locale) {
  try {
    return new Intl.DateTimeFormat(locale || navigator.language || 'de-DE', { weekday: 'short', day: 'numeric', month: 'long' }).format(now);
  } catch (e) {
    return now.toDateString();
  }
}

export function fontPx(s, W) {
  return s.size * W;
}
export function dateSize(s, W) {
  return Math.max(0.034 * W, fontPx(s, W) * 0.09);
}

/** Maße der Uhr in Bildschirm-Pixeln. ctx wird nur zum Messen genutzt. */
export function layout(ctx, s, W, H, now, is24) {
  const fpx = fontPx(s, W);
  ctx.font = `${fpx}px ${family(s.font)}`;
  const m = ctx.measureText('0123456789');
  const asc = m.actualBoundingBoxAscent;
  const desc = m.actualBoundingBoxDescent;
  const lineH = asc + desc;
  const lines = timeLines(now, s.style, is24);
  const gap = s.style === 'stack' ? s.gap * fpx : 0;
  const blockH = lines.length * lineH + (lines.length - 1) * gap;
  const cx = s.x * W;
  const top = s.y * H - blockH / 2;
  const baselines = lines.map((_, i) => top + i * (lineH + gap) + asc);
  let width = 0;
  for (const l of lines) width = Math.max(width, ctx.measureText(l).width);
  const ds = dateSize(s, W);
  const dateBase = s.datePos === 'below' ? top + blockH + ds * 1.2 : top - ds * 0.5;
  let boxTop = top;
  let boxBottom = top + blockH;
  if (s.date) {
    if (s.datePos === 'below') boxBottom = dateBase + ds * 0.3;
    else boxTop = dateBase - ds * 0.8;
  }
  return { fpx, asc, desc, lineH, lines, gap, blockH, cx, top, baselines, width, ds, dateBase, box: { x: cx - width / 2, y: boxTop, w: width, h: boxBottom - boxTop } };
}

function rgba(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/**
 * Zeichnet Uhr und Datum. Der Kontext muss so transformiert sein, dass 1 Einheit = 1 Bildschirm-Pixel ist.
 * glass: Canvas mit dem weichgezeichneten Bildschirm-Hintergrund (beliebige Auflösung) für die Füllung „Glas“.
 */
export function drawClock(ctx, s, W, H, now, is24, glass, locale) {
  const L = layout(ctx, s, W, H, now, is24);
  const op = Math.max(0, Math.min(1, s.opacity));
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  if (s.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 0.025 * W;
    ctx.shadowOffsetY = 0.004 * W;
  }
  ctx.font = `${L.fpx}px ${family(s.font)}`;
  for (let i = 0; i < L.lines.length; i++) {
    const t = L.lines[i];
    const y = L.baselines[i];
    if (s.fill === 'outline') {
      ctx.strokeStyle = rgba(s.color, op);
      ctx.lineWidth = s.outline * L.fpx;
      ctx.strokeText(t, L.cx, y);
    } else if (s.fill === 'glass') {
      if (glass) {
        const p = ctx.createPattern(glass, 'no-repeat');
        p.setTransform(new DOMMatrix().scale(W / glass.width, H / glass.height));
        ctx.fillStyle = p;
        ctx.globalAlpha = op;
        ctx.fillText(t, L.cx, y);
        ctx.globalAlpha = 1;
        ctx.shadowColor = 'transparent';
      }
      ctx.fillStyle = rgba(s.color, 0.28 * op);
      ctx.fillText(t, L.cx, y);
      ctx.strokeStyle = `rgba(255,255,255,${0.55 * op})`;
      ctx.lineWidth = Math.max(1, 0.012 * L.fpx);
      ctx.strokeText(t, L.cx, y);
      if (s.shadow) ctx.shadowColor = 'rgba(0,0,0,0.35)';
    } else {
      ctx.fillStyle = rgba(s.color, op);
      ctx.fillText(t, L.cx, y);
    }
  }
  if (s.date) {
    ctx.font = `${L.ds}px ${DATE_FAMILY}`;
    ctx.fillStyle = s.fill === 'glass' ? `rgba(255,255,255,${0.92 * op})` : rgba(s.color, op);
    ctx.fillText(dateText(now, locale), L.cx, L.dateBase);
  }
  ctx.restore();
  return L;
}

/** Größe so begrenzen, dass die breiteste Zeile höchstens maxW (relativ) breit ist. */
export function fitSize(ctx, s, W, H, maxW = 0.86) {
  const probe = { ...s };
  const L = layout(ctx, probe, W, H, new Date(2026, 0, 1, 20, 48), true);
  if (L.width > maxW * W) return s.size * (maxW * W) / L.width;
  return s.size;
}
