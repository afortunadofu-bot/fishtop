// The simulation. Units are pixels (one terminal cell is 1 px wide, 2 px tall)
// and seconds. No terminal code in here, so it can be tested headless.
import { species } from './school.js';

const MB = 1024 * 1024;
const BONES = 14; // zombies hold no memory, so give the skeleton a readable size
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function lengthFor(mem, width, height = Infinity) {
  const l = 5 + 4.2 * Math.log2(1 + mem / (40 * MB));
  return clamp(l, 5, Math.max(8, Math.min(width * 0.32, height * 0.75)));
}

export const speedFor = (cpu) => 2.2 + Math.min(cpu, 200) * 0.22;

export class Tank {
  constructor(w, h, { rng = Math.random } = {}) {
    this.rng = rng;
    this.fish = new Map();
    this.bubbles = [];
    this.splashes = [];
    this.t = 0;
    this.level = 0.5; // fraction of RAM in use
    this.cpu = 0;
    this.resize(w, h);
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
    this.floor = h - 3;
    for (const f of this.fish.values()) {
      f.x = clamp(f.x, 0, w);
      f.y = clamp(f.y, this.surface + 2, this.floor - 2);
    }
    this.weeds = [];
    const n = Math.max(2, Math.round(w / 13));
    for (let i = 0; i < n; i++) {
      this.weeds.push({
        x: Math.round(((i + 0.15 + this.rng() * 0.7) / n) * w),
        len: 5 + this.rng() * h * 0.2,
        phase: this.rng() * 6.28,
        hue: this.rng(),
      });
    }
  }

  // Water level is RAM in use. A full tank is a full machine.
  get surface() {
    return 1 + (1 - clamp(this.level, 0, 1)) * this.h * 0.4;
  }

  // Roughly one fish per 230 px of water keeps labels legible.
  get capacity() {
    return clamp(Math.floor((this.w * this.h) / 230), 4, 48);
  }

  // Give fish room to swim. Big ones share most of the water, small ones have a
  // reserve (plus whatever the big ones left), so a whale cannot empty the tank.
  thin(cast) {
    const deep = this.floor - this.surface;
    const water = this.w * deep;
    const sized = cast.map((e, i) => {
      const l = e.zombie ? BONES : lengthFor(e.mem, this.w, deep);
      return { e, i, big: l >= 15, need: l * l * 0.36 + 6 };
    });
    const keep = new Set();
    const fill = (list, room) => {
      for (const s of list) {
        if (s.i > 0 && s.need > room) continue;
        keep.add(s.e);
        room -= s.need;
      }
      return Math.max(0, room);
    };
    const spare = fill(sized.filter((s) => s.big), water * 0.36);
    fill(sized.filter((s) => !s.big), water * 0.1 + spare * 0.8);
    return cast.filter((e) => keep.has(e));
  }

  // `alive` answers "does this still exist, even though it is not in the cast?"
  // which is the difference between swimming away and dying.
  sync(cast, { alive = () => false, isNew = () => false } = {}) {
    const wanted = new Set();
    const first = this.fish.size === 0;
    for (const e of cast) {
      wanted.add(e.key);
      let f = this.fish.get(e.key);
      if (f && f.state !== 'swim') {
        f.state = 'swim'; // came back before it was gone
        f.fade = 1;
      }
      if (!f) f = this.#spawn(e, first, isNew(e));
      f.entry = e;
      f.kind = species(e.mem, e.cpu, e.zombie);
      f.target = e.zombie ? BONES : lengthFor(e.mem, this.w, this.floor - this.surface);
      f.speed = speedFor(e.cpu);
    }
    for (const f of this.fish.values()) {
      if (wanted.has(f.key) || f.state !== 'swim') continue;
      f.state = alive(f.entry) ? 'leave' : 'dead';
      f.age = 0;
    }
  }

  #spawn(e, first, fresh) {
    const dir = this.rng() < 0.5 ? -1 : 1;
    const target = lengthFor(e.mem, this.w, this.floor - this.surface);
    const spot = () => [this.rng() * this.w, this.surface + 4 + this.rng() * Math.max(1, this.floor - this.surface - 8)];
    let [x, depth] = spot();
    if (first) {
      // Best of a few random spots, so the opening frame is not a pile-up.
      const clearance = ([px, py]) =>
        Math.min(...[...this.fish.values()].map((o) => Math.hypot(px - o.x, (py - o.y) * 2) - (o.len + target) / 2));
      let best = clearance([x, depth]);
      for (let i = 0; i < 14; i++) {
        const c = spot();
        if (clearance(c) > best) {
          best = clearance(c);
          [x, depth] = c;
        }
      }
    }
    const f = {
      key: e.key,
      state: 'swim',
      dir,
      len: first ? target : 3,
      x: first ? x : dir > 0 ? -target : this.w + target,
      y: depth,
      home: depth,
      vy: 0,
      phase: this.rng() * 6.28,
      wander: this.rng() * 6.28,
      hue: hash(e.name) % 360,
      pattern: (hash(e.name) >>> 9) % 3,
      fade: 1,
      age: 0,
    };
    if (fresh && !first) {
      // Newborn processes are dropped in from above, like feeding time.
      f.x = this.w * (0.1 + this.rng() * 0.8);
      f.y = this.surface;
      f.vy = 9;
      this.splashes.push({ x: f.x, age: 0 });
    }
    this.fish.set(e.key, f);
    return f;
  }

  step(dt) {
    this.t += dt;
    const top = this.surface;
    const list = [...this.fish.values()];

    for (const f of list) {
      f.age += dt;
      if (f.state === 'dead') {
        f.vy = -3.2;
        f.y = Math.max(top + f.len * 0.12, f.y + f.vy * dt);
        f.x += Math.sin(this.t * 1.3 + f.phase) * dt;
        if (f.age > 4) f.fade -= dt / 1.5;
        if (f.fade <= 0) this.fish.delete(f.key);
        continue;
      }
      f.len += (f.target - f.len) * Math.min(1, dt * 1.5);
      f.phase += dt * (3 + f.speed * 0.45);
      const speed = f.state === 'leave' ? Math.max(14, f.speed) : f.speed;
      f.x += f.dir * speed * dt;

      if (f.state === 'leave') {
        if (f.x < -f.len || f.x > this.w + f.len) this.fish.delete(f.key);
        continue;
      }
      const half = f.len / 2;
      if (f.x < half * 0.8 && f.dir < 0) f.dir = 1;
      else if (f.x > this.w - half * 0.8 && f.dir > 0) f.dir = -1;
      else if (this.rng() < dt * 0.02) f.dir *= -1;

      const tall = f.len * 0.24;
      const lo = top + tall + 1;
      const hi = Math.max(lo, this.floor - tall - 1);
      const goal = clamp(f.home + Math.sin(this.t * 0.25 + f.wander) * 4, lo, hi);
      f.vy += (goal - f.y) * dt * 0.7;
      f.vy *= Math.max(0, 1 - dt * 1.4);
      f.y = clamp(f.y + f.vy * dt, Math.min(lo, f.y + 9 * dt), hi);
    }

    // Keep neighbours from stacking on one another.
    const swim = list.filter((f) => f.state === 'swim');
    for (let i = 0; i < swim.length; i++) {
      for (let j = i + 1; j < swim.length; j++) {
        const a = swim[i];
        const b = swim[j];
        const dx = Math.abs(a.x - b.x);
        const need = (a.len + b.len) * 0.25 + 2;
        const dy = b.y - a.y;
        if (dx > (a.len + b.len) / 2 || Math.abs(dy) > need) continue;
        const push = (need - Math.abs(dy)) * dt * 0.8 * (dy >= 0 ? 1 : -1);
        const wa = b.len / (a.len + b.len); // the small one gives way
        a.y -= push * wa;
        b.y += push * (1 - wa);
        a.home = clamp(a.home - push * wa, top + 3, this.floor - 3);
        b.home = clamp(b.home + push * (1 - wa), top + 3, this.floor - 3);
      }
    }

    // Bubbles track total CPU load.
    if (this.rng() < dt * (0.6 + this.cpu * 0.08)) {
      const src = swim.length && this.rng() < 0.7 ? swim[Math.floor(this.rng() * swim.length)] : null;
      this.bubbles.push({
        x: src ? src.x + (src.dir * src.len) / 2 : this.rng() * this.w,
        y: src ? src.y : this.floor - 1,
        phase: this.rng() * 6.28,
      });
    }
    for (const b of this.bubbles) {
      b.y -= dt * 7;
      b.x += Math.sin(this.t * 3 + b.phase) * dt * 1.6;
    }
    this.bubbles = this.bubbles.filter((b) => b.y > top);
    for (const s of this.splashes) s.age += dt;
    this.splashes = this.splashes.filter((s) => s.age < 0.9);
  }

  at(px, py) {
    let best = null;
    let bestD = Infinity;
    for (const f of this.fish.values()) {
      if (f.state !== 'swim') continue;
      const dx = Math.abs(px - f.x) / (f.len / 2 + 1.5);
      const dy = Math.abs(py - f.y) / (f.len * 0.24 + 2);
      const d = Math.max(dx, dy);
      if (d <= 1 && d < bestD) {
        best = f;
        bestD = d;
      }
    }
    return best;
  }
}
