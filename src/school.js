// From a raw process list to "things that deserve a fish".
const MB = 1024 * 1024;

export function species(mem, cpu, zombie = false) {
  if (zombie) return 'skeleton';
  if (cpu >= 80) return 'shark';
  if (mem >= 2048 * MB) return 'whale';
  if (mem >= 600 * MB) return 'tuna';
  if (mem >= 150 * MB) return 'snapper';
  if (mem >= 40 * MB) return 'clownfish';
  return 'minnow';
}

export function groupByName(procs) {
  const groups = new Map();
  for (const p of procs) {
    let g = groups.get(p.name);
    if (!g) {
      g = { key: `app:${p.name}`, name: p.name, mem: 0, cpu: 0, count: 0, zombies: 0, members: [] };
      groups.set(p.name, g);
    }
    g.mem += p.mem;
    g.cpu += p.cpu;
    g.count++;
    if (p.zombie) g.zombies++;
    g.members.push(p);
  }
  return [...groups.values()].map((g) => ({ ...g, zombie: g.zombies === g.count }));
}

export const asSingles = (procs) =>
  procs.map((p) => ({
    key: p.key, name: p.name, mem: p.mem, cpu: p.cpu, count: 1, zombie: p.zombie, members: [p],
  }));

const score = (e) => Math.log2(1 + e.mem / (8 * MB)) + Math.min(e.cpu, 400) * 0.12 + (e.zombie ? 6 : 0);

// Pick who gets into the tank. Fish already swimming get a small bonus so the
// cast does not reshuffle on every sample.
export function pickCast(entries, limit, current = new Set()) {
  return entries
    .map((e) => ({ e, s: score(e) + (current.has(e.key) ? 0.6 : 0) }))
    .sort((a, b) => b.s - a.s || a.e.name.localeCompare(b.e.name))
    .slice(0, limit)
    .map((x) => x.e);
}

export function fmtMem(bytes) {
  const mb = bytes / MB;
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  if (mb >= 10) return `${Math.round(mb)} MB`;
  return `${mb.toFixed(1)} MB`;
}
