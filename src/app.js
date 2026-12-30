import { Sampler, protectedReason } from './procs.js';
import { DemoSampler } from './demo.js';
import { groupByName, asSingles, pickCast, fmtMem, species } from './school.js';
import { Tank } from './tank.js';
import { Canvas, paint, fit, textWidth } from './paint.js';
import { Screen, detectColor } from './screen.js';

const BAR = [8, 14, 30];
const DIM = [122, 146, 170];
const TXT = [222, 236, 246];
const HOT = [255, 236, 130];
const RED = [255, 122, 108];
const SPARK = '▁▂▃▄▅▆▇█';

// All state and drawing, no I/O. The CLI and the demo recorder both drive this.
export class App {
  constructor({ cols, rows, labels = true, rng, demo = false }) {
    Object.assign(this, { labels, demo });
    this.view = { mode: 'apps' };
    this.history = [];
    this.selected = null;
    this.confirm = null;
    this.note = null;
    this.paused = false;
    this.tank = new Tank(cols, (rows - 2) * 2, { rng });
    this.resize(cols, rows);
  }

  resize(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.cv = new Canvas(cols, rows);
    this.water = new Canvas(cols, rows - 2);
    this.tank.resize(cols, (rows - 2) * 2);
  }

  entries() {
    if (!this.sample) return [];
    if (this.view.mode === 'apps') return groupByName(this.sample.procs);
    const procs = this.view.mode === 'school' ? this.sample.procs.filter((p) => p.name === this.view.name) : this.sample.procs;
    return asSingles(procs);
  }

  setView(view) {
    this.view = view;
    this.selected = null;
    this.confirm = null;
    this.tank.fish.clear();
    this.refresh();
  }

  onSample(s) {
    // "New" means it was not in the previous sample, not merely new to the cast.
    const seen = this.sample ? new Set(this.entries().map((e) => e.key)) : null;
    this.sample = s;
    this.history.push(s.cpu);
    if (this.history.length > 12) this.history.shift();
    this.tank.cpu = s.cpu;
    this.tank.level = s.memUsed / s.memTotal;
    this.refresh(seen);
    if (this.view.mode === 'school' && !this.entries().length) this.setView({ mode: 'apps' });
  }

  refresh(seen = null) {
    const entries = this.entries();
    const living = new Set(entries.map((e) => e.key));
    const current = new Set([...this.tank.fish.values()].filter((f) => f.state === 'swim').map((f) => f.key));
    this.total = entries.length;
    this.tank.sync(this.tank.thin(pickCast(entries, this.tank.capacity, current)), {
      alive: (e) => living.has(e.key),
      isNew: (e) => seen !== null && !seen.has(e.key),
    });
    if (this.selected && !living.has(this.selected)) {
      this.selected = null;
      this.confirm = null;
    }
  }

  get fish() {
    const f = this.selected && this.tank.fish.get(this.selected);
    return f && f.state === 'swim' ? f : null;
  }

  say(text, color = TXT, secs = 4) {
    this.note = { text, color, until: this.tank.t + secs };
  }

  cycle(step) {
    const list = [...this.tank.fish.values()]
      .filter((f) => f.state === 'swim')
      .sort((a, b) => b.entry.mem - a.entry.mem || (a.key < b.key ? -1 : 1));
    if (!list.length) return;
    const i = list.findIndex((f) => f.key === this.selected);
    this.selected = list[i < 0 ? (step > 0 ? 0 : list.length - 1) : (i + step + list.length) % list.length].key;
    this.confirm = null;
  }

  click(col, row) {
    this.confirm = null;
    this.selected = this.tank.at(col, (row - 1) * 2 + 1)?.key ?? null;
  }

  dive() {
    const f = this.fish;
    if (f && this.view.mode === 'apps' && f.entry.count > 1) this.setView({ mode: 'school', name: f.entry.name });
  }

  back() {
    if (this.confirm) this.confirm = null;
    else if (this.selected) this.selected = null;
    else if (this.view.mode !== 'apps') this.setView({ mode: 'apps' });
  }

  askKill() {
    const f = this.fish;
    if (!f) return this.say('Pick a fish first: click it, or press Tab');
    if (f.entry.count > 1) return this.say(`${f.entry.name} is a school of ${f.entry.count}. Press Enter to dive in and pick one`, HOT);
    const p = f.entry.members[0];
    const why = protectedReason(p);
    if (why) return this.say(`Not catching ${p.name}: ${why}`, RED);
    this.confirm = { key: p.key, pid: p.pid, name: p.name };
  }

  // Returns the pid to kill, or null. Looks the process up again in the latest
  // sample so a reused pid is never hit.
  confirmKill() {
    const c = this.confirm;
    this.confirm = null;
    if (!c) return null;
    if (!this.sample.procs.some((p) => p.key === c.key)) {
      this.say(`${c.name} already got away`);
      return null;
    }
    return c;
  }

  step(dt) {
    if (!this.paused) this.tank.step(dt);
    if (this.note && this.tank.t > this.note.until) this.note = null;
  }

  draw() {
    const { cv, water } = this;
    paint(water, this.tank, {
      selected: this.fish,
      labels: this.labels,
      label: (f) => (f.entry.count > 1 ? `${f.entry.name} ×${f.entry.count}` : f.entry.name),
    });
    cv.text.clear();
    cv.px.fill(0);
    cv.px.set(water.px, cv.w * 2 * 3);
    for (const [i, t] of water.text) cv.text.set(i + cv.cols, t);
    this.#bar(0);
    this.#bar(cv.rows - 1);
    this.#top();
    this.#bottom();
    return cv;
  }

  #bar(row) {
    this.cv.write(0, row, ' '.repeat(this.cv.cols), TXT, BAR);
  }

  #top() {
    const s = this.sample;
    const { cv } = this;
    cv.write(1, 0, 'fishtop', HOT, BAR);
    if (!s) return cv.write(10, 0, 'filling the tank...', DIM, BAR);
    const spark = this.history.map((v) => SPARK[Math.min(7, Math.floor(v / 12.5))]).join('');
    const where = this.view.mode === 'school' ? `inside ${this.view.name}` : `${s.procs.length} processes`;
    const parts = [
      [`CPU ${spark} ${Math.round(s.cpu)}%`, s.cpu > 85 ? RED : TXT],
      [`RAM ${fmtMem(s.memUsed)} / ${fmtMem(s.memTotal)}`, s.memUsed / s.memTotal > 0.9 ? RED : TXT],
      [where, DIM],
    ];
    let col = 11;
    for (const [str, c] of parts) {
      if (col + textWidth(str) > cv.cols) break;
      cv.write(col, 0, str, c, BAR);
      col += textWidth(str) + 3;
    }
    const tag = this.paused ? 'paused' : this.demo ? 'demo tank' : '';
    if (tag && col + tag.length < cv.cols) cv.write(cv.cols - tag.length - 1, 0, tag, DIM, BAR);
  }

  #bottom() {
    const { cv } = this;
    const row = cv.rows - 1;
    const put = (str, c) => cv.write(1, row, fit(str, cv.cols - 2), c, BAR);
    if (this.confirm) return put(`Kill ${this.confirm.name} (pid ${this.confirm.pid})?  y / n`, RED);
    if (this.note) return put(this.note.text, this.note.color);
    const f = this.fish;
    if (f) {
      const e = f.entry;
      const id = e.count > 1 ? `${e.count} processes` : `pid ${e.members[0].pid}`;
      const keys = e.count > 1 ? 'Enter dive in' : 'k kill';
      return put(`${e.name}  ${id}  ${fmtMem(e.mem)}  ${e.cpu.toFixed(1)}% CPU  ${species(e.mem, e.cpu, e.zombie)}   [${keys}  Esc back]`, HOT);
    }
    const mode = this.view.mode === 'apps' ? 'g every process' : 'g group by app';
    put(`click or Tab select   Enter dive   k kill   ${mode}   l labels   p pause   q quit`, DIM);
  }
}

export function runTui({ demo = false, fps = 12, interval = 2000, labels = true } = {}) {
  const { stdin, stdout } = process;
  const size = () => [Math.max(20, stdout.columns || 80), Math.max(8, stdout.rows || 24)];
  const [cols, rows] = size();
  const app = new App({ cols, rows, labels, demo });
  const screen = new Screen(detectColor());
  const onSample = (s) => app.onSample(s);
  const sampler = demo
    ? new DemoSampler({ interval, onSample })
    : new Sampler({ interval, onSample, onError: (e) => quit(1, `fishtop: ${e.message}`) });

  let done = false;
  let timer;
  const quit = (code = 0, message = '') => {
    if (done) return;
    done = true;
    clearInterval(timer);
    sampler.stop();
    stdout.write('\x1b[?1006l\x1b[?1000l\x1b[0m\x1b[?25h\x1b[?1049l');
    if (stdin.isTTY) stdin.setRawMode(false);
    if (message) console.error(message);
    process.exit(code);
  };

  const kill = () => {
    const c = app.confirmKill();
    if (!c) return;
    if (demo) {
      for (const p of app.sample.procs) if (p.key === c.key) sampler.killed.add(p.key);
      app.onSample(sampler.sample());
      return app.say(`Caught ${c.name}`);
    }
    try {
      process.kill(c.pid, 'SIGTERM');
      app.say(`Caught ${c.name} (pid ${c.pid})`);
    } catch (e) {
      app.say(e.code === 'EPERM' ? `${c.name} is not yours to kill (permission denied)` : `${c.name}: ${e.message}`, RED);
    }
  };

  const onKey = (k) => {
    if (k === '\x03' || k === 'q') return quit();
    if (app.confirm) return k === 'y' || k === 'Y' ? kill() : app.back();
    if (k === '\t' || k === '\x1b[C' || k === '\x1b[B') app.cycle(1);
    else if (k === '\x1b[Z' || k === '\x1b[D' || k === '\x1b[A') app.cycle(-1);
    else if (k === '\r' || k === '\n') app.dive();
    else if (k === '\x1b' || k === '\x7f') app.back();
    else if (k === 'k') app.askKill();
    else if (k === 'g') app.setView({ mode: app.view.mode === 'apps' ? 'all' : 'apps' });
    else if (k === 'l') app.labels = !app.labels;
    else if (k === 'p' || k === ' ') app.paused = !app.paused;
  };

  stdout.write('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[?1000h\x1b[?1006h');
  if (stdin.isTTY) stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.on('data', (chunk) => {
    // One read can carry several keys or mouse reports.
    for (const m of chunk.matchAll(/\x1b\[<(\d+);(\d+);(\d+)([Mm])|\x1b\[[A-Z]|[\s\S]/g)) {
      if (m[1] === undefined) onKey(m[0]);
      else if (m[1] === '0' && m[4] === 'M') app.click(Number(m[2]) - 1, Number(m[3]) - 1);
    }
  });
  stdout.on('resize', () => {
    app.resize(...size());
    app.refresh();
    screen.reset();
    stdout.write('\x1b[2J');
  });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => quit());
  process.on('uncaughtException', (e) => quit(1, e.stack));

  sampler.start();
  let last = performance.now();
  timer = setInterval(() => {
    if (stdout.writableNeedDrain) return; // slow terminal or ssh: drop the frame
    const now = performance.now();
    app.step(Math.min(0.25, (now - last) / 1000));
    last = now;
    stdout.write(screen.frame(app.draw()));
  }, 1000 / fps);
}

// Two samples are needed before CPU numbers mean anything.
export function snapshot({ demo = false } = {}) {
  if (demo) return Promise.resolve(new DemoSampler({}).sample());
  return new Promise((resolve, reject) => {
    const s = new Sampler({
      interval: 600,
      onError: reject,
      onSample: (x) => {
        if (x.n < 2) return;
        s.stop();
        resolve(x);
      },
    }).start();
  });
}
