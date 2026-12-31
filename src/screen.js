// Terminal output: half-block cells, only the ones that changed since last frame.
export function detectColor(env = process.env, platform = process.platform) {
  if (/^(truecolor|24bit)$/i.test(env.COLORTERM || '')) return 'truecolor';
  if (env.WT_SESSION || /^(iTerm\.app|vscode|WezTerm|ghostty|Hyper)$/.test(env.TERM_PROGRAM || '')) return 'truecolor';
  if (/kitty|alacritty|ghostty|direct/.test(env.TERM || '')) return 'truecolor';
  if (platform === 'win32') return 'truecolor'; // conhost has had it since Windows 10 1703
  return '256';
}

export function to256(r, g, b) {
  if (Math.abs(r - g) < 10 && Math.abs(g - b) < 10) {
    if (r < 8) return 16;
    if (r > 248) return 231;
    return 232 + Math.min(23, Math.round((r - 8) / 10));
  }
  const q = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.min(5, Math.floor((v - 35) / 40)));
  return 16 + 36 * q(r) + 6 * q(g) + q(b);
}

// Collapse to 6 bits per channel so slow gradients do not repaint every frame.
const quant = (c) => ((c[0] & 0xfc) << 16) | ((c[1] & 0xfc) << 8) | (c[2] & 0xfc);

// Text over water or fish: darken whatever is behind it so it stays readable.
const shade = (a, b) => [0, 1, 2].map((k) => (a[k] + b[k]) * 0.24);

export function cellsOf(cv) {
  const cells = new Array(cv.cols * cv.rows);
  const { px } = cv;
  const at = (i) => ((px[i] & 0xfc) << 16) | ((px[i + 1] & 0xfc) << 8) | (px[i + 2] & 0xfc);
  for (let row = 0; row < cv.rows; row++) {
    for (let col = 0; col < cv.cols; col++) {
      const i = row * cv.cols + col;
      const t = cv.text.get(i);
      if (!t) {
        const up = (row * 2 * cv.cols + col) * 3;
        cells[i] = { ch: '▀', fg: at(up), bg: at(up + cv.cols * 3) };
        continue;
      }
      if (t.ch === '' && i > 0) {
        cells[i] = { ch: '', fg: cells[i - 1].fg, bg: cells[i - 1].bg };
        continue;
      }
      cells[i] = { ch: t.ch, fg: quant(t.fg), bg: quant(t.bg || shade(cv.get(col, row * 2), cv.get(col, row * 2 + 1))) };
    }
  }
  return cells;
}

export class Screen {
  constructor(color = 'truecolor') {
    this.color = color;
    this.prev = null;
  }
  reset() {
    this.prev = null;
  }
  #sgr(kind, c) {
    const r = c >> 16;
    const g = (c >> 8) & 255;
    const b = c & 255;
    return this.color === 'truecolor' ? `${kind};2;${r};${g};${b}` : `${kind};5;${to256(r, g, b)}`;
  }
  frame(cv) {
    const cells = cellsOf(cv);
    const prev = this.prev && this.prev.length === cells.length ? this.prev : null;
    let out = '';
    let fg = -1;
    let bg = -1;
    let at = -2;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const p = prev?.[i];
      if (p && p.ch === c.ch && p.fg === c.fg && p.bg === c.bg) continue;
      if (at !== i - 1 || i % cv.cols === 0) out += `\x1b[${Math.floor(i / cv.cols) + 1};${(i % cv.cols) + 1}H`;
      const sgr = [];
      if (c.fg !== fg) sgr.push(this.#sgr(38, (fg = c.fg)));
      if (c.bg !== bg) sgr.push(this.#sgr(48, (bg = c.bg)));
      if (sgr.length) out += `\x1b[${sgr.join(';')}m`;
      out += c.ch;
      at = i;
    }
    this.prev = cells;
    // synchronized update: terminals that support it will not tear
    return out ? `\x1b[?2026h${out}\x1b[0m\x1b[?2026l` : '';
  }
}
