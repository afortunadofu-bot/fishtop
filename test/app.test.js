import test from 'node:test';
import assert from 'node:assert/strict';
import { App } from '../src/app.js';
import { mulberry32, Tank, lengthFor, speedFor } from '../src/tank.js';
import { groupByName, pickCast, species } from '../src/school.js';
import { Screen, cellsOf } from '../src/screen.js';
import { Canvas, fit, textWidth } from '../src/paint.js';

const MB = 1024 * 1024;
const proc = (pid, name, mem = 100, cpu = 1, extra = {}) => ({ pid, key: `${pid}:0`, name, mem: mem * MB, cpu, zombie: false, ...extra });
const sample = (procs) => ({ n: 1, procs, cpu: 20, memTotal: 1000 * MB, memUsed: 500 * MB });
const make = (procs, size = {}) => {
  const app = new App({ cols: 100, rows: 30, rng: mulberry32(1), ...size });
  app.onSample(sample(procs));
  return app;
};
const run = (app, secs) => { for (let i = 0; i < secs * 10; i++) app.step(0.1); };

test('species follow memory, cpu and state', () => {
  assert.equal(species(10 * MB, 0), 'minnow');
  assert.equal(species(4000 * MB, 0), 'whale');
  assert.equal(species(10 * MB, 95), 'shark');
  assert.equal(species(0, 0, true), 'skeleton');
});

test('more memory is a longer fish, more cpu is a faster one', () => {
  assert.ok(lengthFor(2000 * MB, 100) > lengthFor(200 * MB, 100));
  assert.ok(speedFor(90) > speedFor(5));
});

test('processes with one name school together', () => {
  const [g] = groupByName([proc(1, 'chrome', 100, 5), proc(2, 'chrome', 300, 7)]);
  assert.equal(g.count, 2);
  assert.equal(g.mem, 400 * MB);
  assert.equal(g.cpu, 12);
});

test('cast prefers the interesting ones and respects the limit', () => {
  const cast = pickCast(groupByName([proc(1, 'tiny', 1, 0), proc(2, 'hog', 5, 100), proc(3, 'big', 4000, 0)]), 2);
  assert.deepEqual(cast.map((c) => c.name).sort(), ['big', 'hog']);
});

test('an exited process floats belly up, then is gone', () => {
  const app = make([proc(1, 'a'), proc(2, 'b')]);
  app.onSample(sample([proc(1, 'a')]));
  assert.equal(app.tank.fish.get('app:b').state, 'dead');
  run(app, 8);
  assert.equal(app.tank.fish.has('app:b'), false);
  assert.equal(app.tank.fish.has('app:a'), true);
});

test('a process that only lost its place in the cast swims away instead', () => {
  const tank = new Tank(100, 60, { rng: mulberry32(1) });
  const [a, b] = groupByName([proc(1, 'a'), proc(2, 'b')]);
  tank.sync([a, b]);
  tank.sync([a], { alive: () => true });
  assert.equal(tank.fish.get('app:b').state, 'leave');
});

test('fish stay in the water', () => {
  const app = make(Array.from({ length: 25 }, (_, i) => proc(i + 10, `p${i}`, 20 + i * 90, i * 5)));
  for (let i = 0; i < 1200; i++) {
    app.step(0.1);
    for (const f of app.tank.fish.values()) {
      assert.ok(f.x > -f.len && f.x < app.tank.w + f.len, `x ${f.x}`);
      assert.ok(f.y > 0 && f.y < app.tank.h, `y ${f.y}`);
    }
  }
});

test('kill: never a whole school, always confirmed, never a stale pid', () => {
  const app = make([proc(5001, 'chrome'), proc(5002, 'chrome'), proc(5003, 'solo')]);
  app.selected = 'app:chrome';
  app.askKill();
  assert.equal(app.confirm, null);
  app.selected = 'app:solo';
  app.askKill();
  assert.equal(app.confirm.pid, 5003);
  assert.equal(app.confirmKill().pid, 5003);
  assert.equal(app.confirmKill(), null, 'confirmation is single use');
  app.askKill();
  app.sample = sample([proc(5003, 'solo', 1, 1, { key: '5003:reused' })]);
  assert.equal(app.confirmKill(), null, 'pid now belongs to something else');
});

test('dive into a school and come back', () => {
  const app = make([proc(5001, 'chrome'), proc(5002, 'chrome'), proc(5003, 'solo')]);
  app.selected = 'app:chrome';
  app.dive();
  assert.deepEqual([...app.tank.fish.keys()].sort(), ['5001:0', '5002:0']);
  app.back();
  assert.ok(app.tank.fish.has('app:solo'));
});

test('clicking a fish selects it', () => {
  const app = make([proc(5001, 'solo', 900)]);
  const f = app.tank.fish.get('app:solo');
  app.click(Math.round(f.x), Math.round(f.y / 2) + 1);
  assert.equal(app.selected, 'app:solo');
  app.click(Math.round((f.x + 50) % 100), 1);
  assert.equal(app.selected, null);
});

test('survives tiny and resized terminals', () => {
  const app = make([proc(5001, 'chrome', 4000), proc(5002, '網易雲音樂', 300)], { cols: 20, rows: 8 });
  for (const [c, r] of [[20, 8], [200, 60], [33, 9]]) {
    app.resize(c, r);
    app.step(0.1);
    assert.equal(cellsOf(app.draw()).length, c * r);
  }
});

test('wide characters take two cells and never split', () => {
  assert.equal(textWidth('網易 ok'), 7);
  assert.equal(textWidth(fit('網易雲音樂播放器', 8)) <= 8, true);
  const cv = new Canvas(4, 1);
  cv.write(0, 0, '網a樂', [255, 255, 255]);
  const cells = cellsOf(cv);
  assert.deepEqual(cells.map((c) => c.ch), ['網', '', 'a', '▀']); // 樂 does not fit
});

test('second identical frame writes nothing', () => {
  const app = make([proc(5001, 'solo')]);
  const screen = new Screen();
  assert.ok(screen.frame(app.draw()).length > 1000);
  assert.equal(screen.frame(app.draw()), '');
});

test('a whale does not empty the tank', () => {
  const app = make([proc(1, 'whale', 60000), proc(2, 'whale2', 50000), ...Array.from({ length: 12 }, (_, i) => proc(i + 10, `small${i}`, 20))]);
  const names = [...app.tank.fish.values()].map((f) => f.entry.name);
  assert.ok(names.includes('whale'));
  assert.ok(names.filter((n) => n.startsWith('small')).length >= 5, names.join());
});
