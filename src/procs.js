// Process sampling. Zero dependencies: /proc on Linux, ps on macOS/BSD, and one
// long-lived PowerShell on Windows (spawning a new one per sample is too slow).
import { spawn, execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';

const LINUX_TICKS_PER_SEC = 100; // USER_HZ, fixed at 100 on every mainstream Linux ABI

// A process can call itself anything, including terminal escape codes.
export function cleanName(name) {
  return String(name)
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '')
    .trim();
}

export function parseWindows(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const f = line.replace(/\r$/, '').split('\t');
    if (f.length < 6) continue;
    const pid = Number(f[0]);
    if (!Number.isInteger(pid) || pid === 0) continue; // pid 0 is "System Idle Process"
    out.push({
      pid,
      ppid: Number(f[1]) || 0,
      cpuMs: Number(f[2]) || 0,
      mem: Number(f[3]) || 0,
      start: f[4],
      zombie: false,
      name: cleanName(f[5]).replace(/\.exe$/i, '') || '?',
    });
  }
  return out;
}

export function parsePsTime(t) {
  // [[dd-]hh:]mm:ss[.cc]
  let days = 0;
  if (t.includes('-')) {
    const [d, rest] = t.split('-');
    days = Number(d);
    t = rest;
  }
  const sec = t.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
  return Math.round((days * 86400 + sec) * 1000);
}

const PS_LINE =
  /^\s*(\d+)\s+(\d+)\s+(\S+)\s+([\d:.-]+)\s+(\d+)\s+(\S+\s+\S+\s+\S+\s+[\d:]+\s+\d{4})\s+(.+)$/;

export function parsePs(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const m = PS_LINE.exec(line);
    if (!m) continue;
    const comm = m[7].trim();
    // comm is a full path on macOS; login shells look like "-zsh"
    const base = comm.slice(comm.lastIndexOf('/') + 1).replace(/^-/, '');
    out.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      zombie: m[3].startsWith('Z'),
      cpuMs: parsePsTime(m[4]),
      mem: Number(m[5]) * 1024,
      start: m[6].replace(/\s+/g, ' '),
      name: cleanName(base) || '?',
    });
  }
  return out;
}

export function parseProcStat(text, pageSize = 4096) {
  // "pid (comm) S ppid ..." - comm may itself contain spaces and parentheses
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < 0) return null;
  const f = text.slice(close + 2).trim().split(/\s+/);
  return {
    pid: Number(text.slice(0, open)),
    ppid: Number(f[1]),
    zombie: f[0] === 'Z',
    cpuMs: ((Number(f[11]) + Number(f[12])) * 1000) / LINUX_TICKS_PER_SEC,
    start: f[19],
    mem: Number(f[21]) * pageSize,
    name: cleanName(text.slice(open + 1, close)) || '?',
  };
}

// The kernel cuts process names at 15 bytes, and newer Node versions call their
// main thread "MainThread". The command line knows better in both cases.
export const vagueName = (comm) => comm === 'MainThread' || Buffer.byteLength(comm) >= 15;

export function nameFromCmdline(comm, cmdline) {
  const argv0 = cmdline.split('\0')[0];
  const base = argv0.slice(argv0.lastIndexOf('/') + 1);
  if (comm === 'MainThread') return cleanName(base.split(' ')[0]) || comm;
  // Only trust it when it continues the short name: titles can be rewritten.
  return base.startsWith(comm) ? cleanName(comm + base.slice(comm.length).split(' ')[0]) : comm;
}

function readLinux(pageSize) {
  const out = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const p = parseProcStat(readFileSync(`/proc/${entry}/stat`, 'utf8'), pageSize);
      if (!p || p.ppid === 2 || p.pid === 2) continue; // kernel threads
      if (vagueName(p.name)) p.name = nameFromCmdline(p.name, readFileSync(`/proc/${entry}/cmdline`, 'utf8'));
      out.push(p);
    } catch {
      // exited between readdir and read
    }
  }
  return out;
}

const run = (cmd, args) =>
  new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { env: { ...process.env, LC_ALL: 'C' }, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout) => (err && !stdout ? reject(err) : resolve(stdout)),
    );
  });

// Turns cumulative CPU time into "percent of one core" between two samples.
export class CpuTracker {
  constructor() {
    this.prev = new Map();
    this.at = 0;
  }
  update(procs, now) {
    const wall = now - this.at;
    const next = new Map();
    for (const p of procs) {
      p.key = `${p.pid}:${p.start}`; // pid alone is not an identity, pids get reused
      const before = this.prev.get(p.key);
      p.cpu = before === undefined || wall <= 0 ? 0 : Math.max(0, ((p.cpuMs - before) / wall) * 100);
      next.set(p.key, p.cpuMs);
    }
    this.prev = next;
    this.at = now;
    return procs;
  }
}

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    idle += c.times.idle;
    for (const v of Object.values(c.times)) total += v;
  }
  return { idle, total };
}

const WINDOWS_SCRIPT = (parent, interval) => `
$ErrorActionPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding $false
$wait=600
while([Diagnostics.Process]::GetProcessById(${parent})){
  $sb=New-Object Text.StringBuilder
  foreach($p in Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,KernelModeTime,UserModeTime,WorkingSetSize,CreationDate){
    $ms=[long](($p.KernelModeTime+$p.UserModeTime)/10000)
    $st=0; if($p.CreationDate){$st=$p.CreationDate.Ticks}
    [void]$sb.Append("$($p.ProcessId)\`t$($p.ParentProcessId)\`t$ms\`t$($p.WorkingSetSize)\`t$st\`t$($p.Name)\`n")
  }
  [Console]::Out.Write($sb.ToString()+"--end--\`n"); [Console]::Out.Flush()
  Start-Sleep -Milliseconds $wait; $wait=${interval}
}`;

export class Sampler {
  constructor({ interval = 2000, onSample, onError = () => {} }) {
    Object.assign(this, { interval, onSample, onError });
    this.tracker = new CpuTracker();
    this.cpuPrev = cpuTimes();
    this.samples = 0;
    this.stopped = false;
  }

  start() {
    if (process.platform === 'win32') this.#startWindows();
    else this.#startUnix();
    return this;
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.child?.kill();
  }

  #emit(procs) {
    if (this.stopped) return;
    const c = cpuTimes();
    const span = c.total - this.cpuPrev.total;
    const cpu = span > 0 ? 100 * (1 - (c.idle - this.cpuPrev.idle) / span) : 0;
    this.cpuPrev = c;
    const mine = this.child?.pid; // do not show our own Windows helper
    const list = this.tracker.update(
      procs.filter((p) => p.pid !== mine),
      Date.now(),
    );
    this.samples++;
    this.onSample({
      n: this.samples,
      procs: list,
      cpu,
      memTotal: os.totalmem(),
      memUsed: os.totalmem() - os.freemem(),
    });
  }

  #startWindows() {
    const encoded = Buffer.from(WINDOWS_SCRIPT(process.pid, this.interval), 'utf16le').toString('base64');
    this.child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
    );
    let buf = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('--end--')) >= 0) {
        const chunk = buf.slice(0, i);
        buf = buf.slice(i + 7);
        this.#emit(parseWindows(chunk));
      }
    });
    this.child.on('error', (e) => this.onError(e));
    this.child.on('exit', (code) => {
      if (!this.stopped) this.onError(new Error(`PowerShell sampler exited (code ${code})`));
    });
  }

  async #startUnix() {
    let pageSize = 4096;
    if (process.platform === 'linux') {
      try {
        pageSize = Number(await run('getconf', ['PAGESIZE'])) || 4096;
      } catch {
        // busybox without getconf: 4096 is right nearly everywhere
      }
    }
    const tick = async () => {
      if (this.stopped) return;
      try {
        const procs =
          process.platform === 'linux'
            ? readLinux(pageSize)
            : parsePs(await run('ps', ['-axo', 'pid=,ppid=,stat=,time=,rss=,lstart=,comm=']));
        this.#emit(procs);
      } catch (e) {
        this.onError(e);
      }
      this.timer = setTimeout(tick, this.samples < 2 ? 600 : this.interval);
    };
    tick();
  }
}

// Never offer to kill something that takes the whole session down with it.
const CRITICAL = new Set([
  'system', 'registry', 'smss', 'csrss', 'wininit', 'winlogon', 'services', 'lsass', 'lsaiso',
  'svchost', 'dwm', 'memory compression', 'secure system', 'fontdrvhost',
  'init', 'systemd', 'launchd', 'kernel_task', 'windowserver', 'loginwindow',
]);

export function protectedReason(p, self = { pid: process.pid, ppid: process.ppid }) {
  if (p.pid <= 4) return 'that one is the ocean itself';
  if (p.pid === self.pid) return 'that is fishtop, and it would rather not';
  if (p.pid === self.ppid) return 'that is the shell you are sitting in';
  if (CRITICAL.has(p.name.toLowerCase())) return `${p.name} keeps your session alive`;
  return null;
}
