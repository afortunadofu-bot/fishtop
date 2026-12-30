#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { runTui, snapshot } from '../src/app.js';
import { groupByName, pickCast, fmtMem, species } from '../src/school.js';
import { fit, textWidth } from '../src/paint.js';

const HELP = `fishtop - htop, but your processes are fish

Usage
  fishtop [options]

Options
  --demo          swim with made-up processes (safe for screenshots)
  --once          print today's catch as a table and exit
  --json          same, as JSON
  --fps <n>       frames per second, 1-60 (default 12)
  --interval <s>  seconds between samples (default 2)
  --no-labels     start with names hidden
  -v, --version
  -h, --help

How to read the tank
  size         memory             shark      using 80%+ of a core
  speed        CPU                skeleton   zombie process
  water level  RAM in use         belly up   it just exited
`;

function fail(msg) {
  console.error(`fishtop: ${msg}\nTry fishtop --help`);
  process.exit(2);
}

let opt;
try {
  opt = parseArgs({
    options: {
      demo: { type: 'boolean' }, once: { type: 'boolean' }, json: { type: 'boolean' },
      fps: { type: 'string', default: '12' }, interval: { type: 'string', default: '2' },
      'no-labels': { type: 'boolean' }, version: { type: 'boolean', short: 'v' }, help: { type: 'boolean', short: 'h' },
    },
  }).values;
} catch (e) {
  fail(e.message);
}

const fps = Number(opt.fps);
const interval = Number(opt.interval);
if (!(fps >= 1 && fps <= 60)) fail('--fps must be between 1 and 60');
if (!(interval >= 0.5 && interval <= 3600)) fail('--interval must be between 0.5 and 3600 seconds');

if (opt.help) console.log(HELP);
else if (opt.version) console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version);
else if (opt.once || opt.json || !process.stdout.isTTY) {
  try {
    const s = await snapshot({ demo: opt.demo });
    const apps = pickCast(groupByName(s.procs), opt.json ? Infinity : 15).map((g) => ({
      name: g.name, species: species(g.mem, g.cpu, g.zombie), processes: g.count,
      memBytes: Math.round(g.mem), cpuPercent: Number(g.cpu.toFixed(1)),
    }));
    if (opt.json) console.log(JSON.stringify({ cpuPercent: Number(s.cpu.toFixed(1)), memUsed: s.memUsed, memTotal: s.memTotal, apps }, null, 2));
    else {
      const pad = (str, n) => str + ' '.repeat(Math.max(0, n - textWidth(str)));
      console.log(`${pad('NAME', 26)}${pad('SPECIES', 11)}${'PROCS'.padStart(5)}${'MEMORY'.padStart(11)}${'CPU'.padStart(9)}`);
      for (const a of apps) {
        console.log(`${pad(fit(a.name, 25), 26)}${pad(a.species, 11)}${String(a.processes).padStart(5)}${fmtMem(a.memBytes).padStart(11)}${`${a.cpuPercent}%`.padStart(9)}`);
      }
    }
  } catch (e) {
    console.error(`fishtop: could not list processes: ${e.message}`);
    process.exitCode = 1;
  }
} else runTui({ demo: opt.demo, fps, interval: interval * 1000, labels: !opt['no-labels'] });
