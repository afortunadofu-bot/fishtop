// Runs the real program against a pretend terminal: keys in, escape codes out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const preload = `data:text/javascript,${encodeURIComponent(`
  for (const s of [process.stdin, process.stdout]) Object.defineProperty(s, 'isTTY', { value: true });
  Object.assign(process.stdout, { columns: 100, rows: 30 });
  process.stdin.setRawMode = (on) => process.stderr.write('raw=' + on + ' ');
`)}`;
const bin = fileURLToPath(new URL('../bin/fishtop.js', import.meta.url));

// The program only sends cells that changed, so keep a copy of the whole screen.
class Terminal {
  rows = Array.from({ length: 30 }, () => new Array(100).fill(' '));
  x = 0;
  y = 0;
  feed(s) {
    for (const m of s.matchAll(/\x1b\[\??([\d;]*)([a-zA-Z])|[^\x1b]/gu)) {
      if (m[2] === 'H') [this.y, this.x] = m[1].split(';').map((n) => n - 1);
      else if (!m[2]) this.rows[this.y][this.x++] = m[0];
    }
  }
  toString() {
    return this.rows.map((r) => r.join('')).join('\n').replace(/▀/g, ' ');
  }
}

// steps: strings are typed, regexes are waited for on screen
function drive(steps) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', preload, bin, '--demo', '--interval', '0.5'], { stdio: 'pipe' });
    let all = '';
    let part = '';
    const term = new Terminal();
    let err = '';
    const queue = [...steps];
    const timer = setTimeout(() => {
      child.kill();
      const rows = term.toString().split('\n');
      reject(new Error(`stuck waiting for ${queue[0]}; top: ${rows[0].trim()}; bottom: ${rows.at(-1).trim()}`));
    }, 12000);
    const pump = () => {
      while (queue.length) {
        if (typeof queue[0] === 'string') child.stdin.write(queue.shift());
        else if (queue[0].test(term.toString())) queue.shift();
        else return;
      }
    };
    child.stdout.setEncoding('utf8').on('data', (d) => {
      all += d;
      // Hold back an escape sequence that was cut in half.
      const text = part + d;
      const cut = /\x1b(\[[?\d;]*)?$/.exec(text)?.index ?? text.length;
      part = text.slice(cut);
      term.feed(text.slice(0, cut));
      pump();
    });
    child.stderr.setEncoding('utf8').on('data', (d) => (err += d));
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, all, err });
    });
  });
}

test('select, dive, kill with confirmation, quit, terminal restored', async () => {
  const r = await drive([
    /fishtop/, '\t', /chrome {2}41 processes/, 'k', /school of 41/, '\r', /inside chrome/,
    '\t', /\[k kill/, 'k', /Kill chrome \(pid \d+\)\? {2}y/, 'n', /\[k kill/, 'k', /Kill chrome/, 'y', /Caught chrome/, 'q',
  ]);
  assert.equal(r.code, 0);
  assert.equal(r.err.trim(), 'raw=true raw=false');
  assert.ok(r.all.startsWith('\x1b[?1049h'));
  assert.ok(r.all.endsWith('\x1b[?1006l\x1b[?1000l\x1b[0m\x1b[?25h\x1b[?1049l'));
});

test('mouse reports and ctrl-c', async () => {
  const click = Array.from({ length: 14 }, (_, i) => `\x1b[<0;${5 + i * 7};${8 + (i % 4) * 5}M`).join('');
  const r = await drive([/fishtop/, click, 'l', 'p', /paused/, '\x03']);
  assert.equal(r.code, 0);
  assert.equal(r.err.trim(), 'raw=true raw=false');
});
