import test from 'node:test';
import assert from 'node:assert/strict';
import { CpuTracker, cleanName, nameFromCmdline, parseProcStat, parsePs, parsePsTime, parseWindows, protectedReason, vagueName } from '../src/procs.js';

test('windows rows: strips .exe, skips idle and garbage', () => {
  const rows = parseWindows('0\t0\t999\t8192\t0\tSystem Idle Process\r\n412\t4\t1500\t1048576\t638\tchrome.exe\r\nbroken\r\n');
  assert.deepEqual(rows, [{ pid: 412, ppid: 4, cpuMs: 1500, mem: 1048576, start: '638', zombie: false, name: 'chrome' }]);
});

test('ps time formats', () => {
  assert.equal(parsePsTime('0:01.50'), 1500);
  assert.equal(parsePsTime('01:02:03'), 3723000);
  assert.equal(parsePsTime('2-00:00:01'), 172801000);
});

test('ps rows: names with spaces, app paths, login shells, zombies', () => {
  const rows = parsePs([
    '  501     1 S      0:12.34  204800 Mon Dec 28 10:10:00 2026 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '  777   501 Z+     0:00.00       0 Mon Dec  8 01:02:03 2026 (thing)',
    '  900   501 Ss     0:00.10    1024 Mon Dec 28 10:10:00 2026 -zsh',
  ].join('\n'));
  assert.deepEqual(rows.map((r) => r.name), ['Google Chrome', '(thing)', 'zsh']);
  assert.equal(rows[0].mem, 204800 * 1024);
  assert.equal(rows[0].cpuMs, 12340);
  assert.deepEqual(rows.map((r) => r.zombie), [false, true, false]);
});

test('/proc stat: comm may contain spaces and parentheses', () => {
  const after = ['S', 10, 1, 1, 0, -1, 0, 0, 0, 0, 0, 250, 50, 0, 0, 20, 0, 1, 0, 98765, 1000000, 256];
  const p = parseProcStat(`42 (tmux: (server) 1) ${after.join(' ')}`, 4096);
  assert.equal(p.name, 'tmux: (server) 1');
  assert.equal(p.ppid, 10);
  assert.equal(p.cpuMs, 3000);
  assert.equal(p.start, '98765');
  assert.equal(p.mem, 256 * 4096);
});

test('linux: truncated and generic names are completed from the command line', () => {
  assert.equal(vagueName('chrome'), false);
  assert.equal(vagueName('hosted-compute-'), true);
  assert.equal(nameFromCmdline('hosted-compute-', '/opt/hosted-compute-agent\0--verbose\0'), 'hosted-compute-agent');
  assert.equal(nameFromCmdline('hosted-compute-', 'hosted-compute-agent --verbose'), 'hosted-compute-agent');
  assert.equal(nameFromCmdline('MainThread', '/usr/local/bin/node\0server.js\0'), 'node');
  assert.equal(nameFromCmdline('MainThread', ''), 'MainThread');
  assert.equal(nameFromCmdline('systemd-resolve', '/usr/lib/other\0'), 'systemd-resolve');
});

test('process names cannot smuggle terminal escapes', () => {
  assert.equal(cleanName('\x1b[2Jevil\u202e\x07'), '[2Jevil');
});

test('cpu is a delta, and a reused pid starts from zero', () => {
  const t = new CpuTracker();
  t.update([{ pid: 5, start: 'a', cpuMs: 1000 }], 10_000);
  assert.equal(t.update([{ pid: 5, start: 'a', cpuMs: 2000 }], 12_000)[0].cpu, 50);
  assert.equal(t.update([{ pid: 5, start: 'b', cpuMs: 9000 }], 14_000)[0].cpu, 0);
});

test('refuses to offer critical processes', () => {
  const self = { pid: 100, ppid: 99 };
  for (const p of [{ pid: 1, name: 'init' }, { pid: 100, name: 'node' }, { pid: 99, name: 'zsh' }, { pid: 700, name: 'LSASS' }]) {
    assert.ok(protectedReason(p, self), p.name);
  }
  assert.equal(protectedReason({ pid: 700, name: 'chrome' }, self), null);
});
