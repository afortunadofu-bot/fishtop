// Records the demo tank as JSON frames. Deterministic: same seed, same fish.
//   node scripts/record.js                 the README clip
//   node scripts/record.js --at 1,7,10     single moments, in seconds
import { App } from '../src/app.js';
import { DemoSampler } from '../src/demo.js';
import { mulberry32 } from '../src/tank.js';
import { cellsOf } from '../src/screen.js';

const at = process.argv.includes('--at') ? process.argv[process.argv.indexOf('--at') + 1].split(',').map(Number) : null;
const FPS = 10;
const LENGTH = 13;
const app = new App({ cols: 110, rows: 32, demo: true, rng: mulberry32(11) });
const sampler = new DemoSampler({ seed: 7 });
sampler.n = 4;

const script = [
  [3.0, () => { app.selected = 'app:chrome'; }],
  [5.0, () => { app.selected = null; }],
  [9.4, () => { app.selected = 'app:chrome'; }],
  [10.2, () => app.dive()],
];

for (let i = 0; i < LENGTH * FPS; i++) {
  const t = i / FPS;
  if (i % (2 * FPS) === 0) app.onSample(sampler.sample());
  while (script.length && t >= script[0][0]) script.shift()[1]();
  app.step(1 / FPS);
  if (at && !at.some((a) => Math.abs(a - t) < 1e-6)) continue;
  const cells = cellsOf(app.draw()).map((c) => [c.ch, c.fg, c.bg]);
  process.stdout.write(`${JSON.stringify({ cols: app.cols, rows: app.rows, ms: 1000 / FPS, cells })}\n`);
}
