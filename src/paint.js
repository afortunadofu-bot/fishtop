// Draws a Tank into a pixel canvas. Everything is procedural: a fish is a
// function from (u, v) to a colour, so it scales to any amount of RAM.
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function hsl(h, s, l) {
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

export class Canvas {
  constructor(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.w = cols;
    this.h = rows * 2;
    this.px = new Uint8ClampedArray(this.w * this.h * 3);
    this.text = new Map();
  }
  set(x, y, c, a = 1) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    for (let k = 0; k < 3; k++) this.px[i + k] += (c[k] - this.px[i + k]) * a;
  }
  get(x, y) {
    const i = (y * this.w + x) * 3;
    return [this.px[i], this.px[i + 1], this.px[i + 2]];
  }
  write(col, row, str, fg, bg = null) {
    for (const ch of str) {
      const wide = charWidth(ch) === 2;
      if (col >= 0 && col + (wide ? 1 : 0) < this.cols && row >= 0 && row < this.rows) {
        this.text.set(row * this.cols + col, { ch, fg, bg });
        // The second half of a wide character: owned by the cell before it.
        if (wide) this.text.set(row * this.cols + col + 1, { ch: '', fg, bg });
      }
      col += wide ? 2 : 1;
    }
  }
}

export function charWidth(ch) {
  const c = ch.codePointAt(0);
  return (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) ||
    (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) ||
    (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x1f300 && c <= 0x1faff) || (c >= 0x20000 && c <= 0x3fffd) ? 2 : 1;
}

export const textWidth = (str) => [...str].reduce((n, ch) => n + charWidth(ch), 0);

export function fit(str, max) {
  if (textWidth(str) <= max) return str;
  let out = '';
  let n = 0;
  for (const ch of str) {
    if (n + charWidth(ch) > max - 1) break;
    out += ch;
    n += charWidth(ch);
  }
  return `${out}\u2026`;
}

const PALETTES = [
  (h) => ({ body: hsl(h, 0.85, 0.58), back: hsl(h, 0.8, 0.42), belly: hsl(h, 0.7, 0.78), mark: hsl(h + 45, 0.95, 0.68) }),
  (h) => ({ body: hsl(h, 0.75, 0.62), back: hsl(h + 20, 0.75, 0.45), belly: [250, 244, 226], mark: hsl(h, 0.8, 0.35) }),
  (h) => ({ body: hsl(h, 0.8, 0.55), back: hsl(h, 0.85, 0.4), belly: hsl(h + 30, 0.9, 0.7), mark: [255, 250, 240] }),
];

const SHARK = { body: [136, 152, 170], back: [92, 108, 130], belly: [226, 232, 238], mark: [92, 108, 130] };
const WHALE = { body: [72, 112, 176], back: [48, 80, 138], belly: [206, 222, 238], mark: [156, 184, 216] };
const BONE = [226, 224, 208];

// Half thickness of the body at u (0 = nose, 1 = tail tip), relative to height.
function profile(kind, u) {
  if (kind === 'whale') return u > 0.84 ? 0 : Math.pow(Math.sin(Math.PI * Math.pow(u / 0.84, 0.55)), 0.62);
  if (kind === 'shark') return u > 0.86 ? 0 : 0.78 * Math.pow(Math.sin(Math.PI * Math.pow(u / 0.86, 0.72)), 0.9);
  return u > 0.8 ? 0 : Math.pow(Math.sin(Math.PI * Math.pow(u / 0.8, 0.78)), 0.75);
}

function tail(kind, u, v) {
  const start = kind === 'whale' ? 0.76 : 0.72;
  if (u < start) return false;
  const k = (u - start) / (1 - start);
  if (kind === 'shark') {
    // heterocercal: the upper lobe is the long one
    return v < 0 ? -v < 0.12 + k * 0.95 && -v > (k - 0.55) * 1.2 : v < 0.12 + k * 0.5 && v > (k - 0.45) * 1.1;
  }
  const spread = kind === 'whale' ? 0.12 + k * 0.6 : 0.14 + k * 0.72;
  return Math.abs(v) < spread && Math.abs(v) > (k - 0.62) * 0.9;
}

function dorsal(kind, u, v, t) {
  if (v > -t * 0.8) return false;
  if (kind === 'whale') return u > 0.6 && u < 0.7 && -v < t + 0.18;
  if (kind === 'shark') return u > 0.34 && u < 0.56 && -v < t + (u - 0.34) * 3.1 && -v < t + 0.62;
  return u > 0.24 && u < 0.62 && -v < t + 0.28 * Math.sin((Math.PI * (u - 0.24)) / 0.38);
}

// t: the profile at u, passed in when a whole column shares it.
export function fishPixel(f, u, v, t = profile(f.kind, u)) {
  const dead = f.state === 'dead';
  const kind = f.kind;
  if (dead) v = -v; // belly up
  else v -= Math.sin(f.phase - u * 3) * 0.2 * u * u;

  const av = Math.abs(v);

  if (kind === 'skeleton') {
    if (u < 0.24) {
      if (av > t * 0.85) return null;
      return u > 0.1 && u < 0.17 && v < 0 && v > -0.4 ? [20, 30, 50] : BONE;
    }
    if (av < 0.1 && u < 0.85) return BONE;
    if (u < 0.72 && av < t * 0.8 && Math.floor(u * f.len) % 3 === 0) return BONE;
    return tail(kind, u, v) && u > 0.8 ? BONE : null;
  }

  const pal = kind === 'shark' ? SHARK : kind === 'whale' ? WHALE : (f.palette ??= PALETTES[f.pattern](f.hue));
  let c = null;
  if (av <= t && t > 0) {
    c = v < -t * 0.45 ? pal.back : v > t * 0.42 ? pal.belly : pal.body;
    if (kind === 'whale' && v > t * 0.42 && u < 0.5 && Math.floor(v * 14) % 2 === 0) c = pal.mark;
    if (kind === 'clownfish' || kind === 'snapper' || kind === 'tuna') {
      const band = kind === 'tuna' ? Math.floor(u * 16) % 4 === 0 && v < 0 : (u > 0.3 && u < 0.38) || (u > 0.56 && u < 0.63);
      if (band) c = pal.mark;
    }
    if (kind === 'shark' && u > 0.22 && u < 0.32 && Math.floor(u * f.len) % 2 === 0 && av < t * 0.5) c = pal.back;
  } else if (tail(kind, u, v) || dorsal(kind, u, v, t)) {
    c = mix(pal.back, pal.mark, kind === 'shark' || kind === 'whale' ? 0 : 0.45);
  }
  if (!c) return null;
  if (dead) {
    const g = c[0] * 0.3 + c[1] * 0.55 + c[2] * 0.15;
    c = mix(c, [g, g, g + 12], 0.8);
  }
  return c;
}

function drawFish(cv, f, selected, waterAt) {
  const half = f.len / 2;
  const tall = Math.max(1.4, f.len * (f.kind === 'shark' ? 0.2 : f.kind === 'whale' ? 0.21 : 0.24));
  const reach = Math.ceil(tall * 1.5);
  const x0 = Math.floor(f.x - half);
  const x1 = Math.ceil(f.x + half);
  for (let x = x0; x <= x1; x++) {
    const along = ((x - f.x) * f.dir) / half; // -1 tail .. 1 nose
    if (along < -1 || along > 1) continue;
    const u = (1 - along) / 2;
    const t = profile(f.kind, u);
    for (let y = Math.floor(f.y - reach); y <= f.y + reach; y++) {
      const c = fishPixel(f, u, (y - f.y) / tall, t);
      if (!c) continue;
      const lit = selected ? mix(c, [255, 255, 255], 0.25) : c;
      cv.set(x, y, f.fade < 1 ? mix(waterAt(y), lit, clamp(f.fade, 0, 1)) : lit);
    }
  }
  if (f.kind === 'skeleton') return;
  const eyeU = f.kind === 'whale' ? 0.2 : 0.17;
  const ex = Math.round(f.x + f.dir * half * (1 - 2 * eyeU));
  const ey = Math.round(f.y + (f.state === 'dead' ? 0.2 : f.kind === 'whale' ? 0.05 : -0.22) * tall);
  if (f.len >= 11) {
    cv.set(ex, ey, [252, 252, 252], f.fade);
    cv.set(ex + f.dir, ey, [16, 20, 36], f.fade);
  } else {
    cv.set(ex, ey, [16, 20, 36], f.fade);
  }
}

const DEEP = [6, 26, 62];
const SHALLOW = [26, 112, 158];
const NIGHT = [9, 12, 24];
const FOAM = [150, 214, 236];
const SAND = [202, 176, 122];
const SAND_DARK = [168, 142, 96];

export function paint(cv, tank, { selected = null, labels = true, label = (f) => f.entry.name } = {}) {
  cv.text.clear();
  const top = tank.surface;
  const waterAt = (y) => mix(SHALLOW, DEEP, Math.pow(clamp((y - top) / (tank.floor - top), 0, 1), 0.7));

  // This runs for every pixel of every frame, so whatever only depends on the
  // row, the column or the diagonal is worked out once.
  const wave = new Float64Array(cv.w);
  const sand = new Float64Array(cv.w);
  for (let x = 0; x < cv.w; x++) {
    wave[x] = top + Math.sin(x * 0.22 + tank.t * 1.4) * 0.6 + Math.sin(x * 0.09 - tank.t) * 0.6;
    sand[x] = tank.floor + Math.sin(x * 0.17) * 0.9;
  }
  // Slanted light shafts that fade with depth. x + 0.55y is a multiple of 1/20.
  const lit = new Uint8Array(20 * cv.w + 11 * cv.h);
  for (let i = 0; i < lit.length; i++) {
    const d = i / 20;
    lit[i] = Math.sin(d * 0.13 + tank.t * 0.18) + Math.sin(d * 0.051 - tank.t * 0.11) > 1.05 ? 1 : 0;
  }
  let i = 0;
  for (let y = 0; y < cv.h; y++) {
    const base = waterAt(y);
    const shaft = mix(base, [140, 214, 230], 0.16 * (1 - clamp((y - top) / (tank.floor - top), 0, 1)));
    for (let x = 0; x < cv.w; x++, i += 3) {
      let c;
      if (y >= sand[x]) c = (x * 7 + y * 13) % 11 === 0 ? SAND_DARK : SAND;
      else if (y < wave[x]) c = NIGHT;
      else if (y < wave[x] + 1) c = FOAM;
      else c = lit[20 * x + 11 * y] ? shaft : base;
      cv.px[i] = c[0];
      cv.px[i + 1] = c[1];
      cv.px[i + 2] = c[2];
    }
  }

  for (const w of tank.weeds) {
    const len = Math.min(w.len, tank.floor - top - 4);
    for (let i = 0; i < len; i++) {
      const sway = Math.sin(tank.t * 0.9 + w.phase + i * 0.28) * (i / len) * 2.2;
      cv.set(w.x + sway, tank.floor - i, mix([18, 92, 70], [70, 178, 96], (i / len) * (0.6 + w.hue * 0.4)));
      if (i % 3 === 1 && i < len - 2) cv.set(w.x + sway + (i % 2 ? 1 : -1), tank.floor - i, [44, 138, 84]);
    }
  }

  for (const b of tank.bubbles) cv.set(b.x, b.y, [196, 234, 246], 0.75);
  for (const s of tank.splashes) {
    for (const k of [-3, -1.5, 1.5, 3]) {
      cv.set(s.x + k * (0.5 + s.age * 2), top - 1 - Math.sin(s.age * 3.4) * 5 * (1 - Math.abs(k) / 6), [190, 232, 246]);
    }
  }

  const all = [...tank.fish.values()].sort((a, b) => b.len - a.len);
  for (const f of all) drawFish(cv, f, f === selected, waterAt);

  if (!labels) return;
  const taken = new Set();
  const ordered = selected ? [selected, ...all.filter((f) => f !== selected)] : all;
  for (const f of ordered) {
    if (f.state === 'leave' || f.fade < 0.6) continue;
    const str = fit(label(f), 26);
    const wide = textWidth(str);
    const row = Math.min(cv.rows - 2, Math.floor((f.y + f.len * 0.26) / 2) + 1);
    const col = clamp(Math.round(f.x - wide / 2), 0, Math.max(0, cv.cols - wide));
    let free = true;
    for (let i = -1; i <= wide; i++) if (taken.has(row * cv.cols + col + i)) free = false;
    if (!free && f !== selected) continue;
    for (let i = 0; i < wide; i++) taken.add(row * cv.cols + col + i);
    cv.write(col, row, str, f === selected ? [255, 236, 130] : f.state === 'dead' ? [150, 158, 172] : [214, 232, 244]);
  }
}
