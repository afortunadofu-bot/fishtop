// A made-up machine, for screenshots and for trying fishtop without showing
// anyone what you are actually running.
import { mulberry32 } from './tank.js';

const MB = 1024 * 1024;
// name, process count, total MB, CPU %
const CAST = [
  ['chrome', 41, 5400, 34], ['node', 9, 1450, 22], ['Docker', 6, 2350, 9], ['Slack', 7, 980, 4],
  ['code', 14, 1700, 18], ['webpack', 1, 760, 128], ['postgres', 8, 310, 3], ['Spotify', 5, 420, 2],
  ['zsh', 6, 48, 0], ['git', 1, 22, 6], ['redis-server', 1, 34, 1], ['python', 3, 260, 11],
  ['Figma', 5, 1120, 7], ['ssh-agent', 1, 9, 0], ['vim', 1, 18, 0], ['tsserver', 2, 690, 14],
  ['nginx', 3, 28, 0], ['cron', 1, 5, 0], ['Zoom', 2, 540, 12], ['esbuild', 1, 95, 5],
];

export class DemoSampler {
  constructor({ interval = 2000, onSample, seed = 7 }) {
    Object.assign(this, { interval, onSample, seed, n: 0 });
    this.rng = mulberry32(seed);
    this.killed = new Set();
  }

  sample() {
    const n = ++this.n;
    const procs = [];
    let pid = 400;
    CAST.forEach(([name, count, mem, cpu], a) => {
      for (let i = 0; i < count; i++) {
        pid += 7;
        const wobble = 0.85 + this.rng() * 0.3;
        procs.push({
          pid, ppid: 1, key: `${pid}:0`, name, zombie: false,
          mem: ((mem * MB) / count) * (1 + 0.04 * Math.sin(n * 0.5 + a)),
          cpu: (cpu / count) * wobble,
        });
      }
    });
    // A little plot: a build runs for a while and exits, and something is undead.
    if (n >= 3 && n % 14 < 8) {
      procs.push({ pid: 9001, ppid: 1, key: `9001:${Math.floor(n / 14)}`, name: 'cargo', zombie: false, mem: 640 * MB, cpu: 96 });
    }
    procs.push({ pid: 666, ppid: 1, key: '666:0', name: 'defunct', zombie: true, mem: 0.1 * MB, cpu: 0 });
    return {
      n,
      procs: procs.filter((p) => !this.killed.has(p.key)),
      cpu: 38 + 14 * Math.sin(n * 0.7),
      memTotal: 32768 * MB,
      memUsed: (22600 + 900 * Math.sin(n * 0.3)) * MB,
    };
  }

  start() {
    const tick = () => this.onSample(this.sample());
    tick();
    this.timer = setInterval(tick, this.interval);
    return this;
  }

  stop() {
    clearInterval(this.timer);
  }
}
