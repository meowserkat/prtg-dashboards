import { GRID, H, W, faults, placeLabels, type Edge, type Pos, type Pt } from "./mapLayout";

/* Places the points of the Network Map. Networks are mostly trees: a core with
 * switches around it, each with more behind it. So it starts from tidy trees and
 * rows, which can't cross by themselves, and then nudges points until links,
 * points and names are clear of each other. The same links always give the same
 * map, and it takes well under a second or two even for large ones. */

const MID: Pt = [W / 2, H / 2 - 4], RX = W / 2 - 62, RY = H / 2 - 38;

export const mapFont = (points: number) => (points > 14 ? 15 : 19);

function around(edges: Edge[]) {
  const m = new Map<string, string[]>();
  for (const [a, b] of edges) { if (!m.has(a)) m.set(a, []); if (!m.has(b)) m.set(b, []); if (!m.get(a)!.includes(b)) { m.get(a)!.push(b); m.get(b)!.push(a); } }
  return m;
}

/** Rings around one point. Everything behind a point stays in its slice. */
function rings(near: Map<string, string[]>, roots: string[], turn: number, stagger: boolean): Pos {
  const kids = new Map<string, string[]>(), depth = new Map<string, number>(), queue: string[] = [];
  for (const r of roots) { depth.set(r, 0); queue.push(r); }
  for (let i = 0; i < queue.length; i++) for (const n of near.get(queue[i])!) if (!depth.has(n)) { depth.set(n, depth.get(queue[i])! + 1); kids.set(queue[i], [...(kids.get(queue[i]) ?? []), n]); queue.push(n); }
  const leaves = (n: string): number => (kids.get(n) ?? []).reduce((c, k) => c + leaves(k), 0) || 1;
  const deep = Math.max(1, ...depth.values()), pos: Pos = {};
  let leaf = 0;
  const put = (n: string, from: number, to: number) => {
    const d = depth.get(n)!, mid = (from + to) / 2, end = !kids.get(n)?.length;
    /* equal steps along the edge of a wide oval, not equal angles */
    const flat = Math.atan2(RY * Math.sin(mid), RX * Math.cos(mid)), t = Math.atan2(Math.sin(flat) / RY, Math.cos(flat) / RX) * 0.5 + 0.5 * mid;
    const at = Math.cos(t - mid) > 0.2 ? t : mid;
    const r = d === 0 ? 0 : (end && stagger && leaf++ % 2 ? 0.66 : 1) * (d / deep);
    pos[n] = [MID[0] + RX * r * Math.cos(d ? mid : at), MID[1] + RY * r * Math.sin(d ? mid : at)];
    let a = from; const all = leaves(n);
    for (const k of kids.get(n) ?? []) { const w = ((to - from) * leaves(k)) / all; put(k, a, a + w); a += w; }
  };
  const total = roots.reduce((c, r) => c + leaves(r), 0);
  let a = turn;
  for (const r of roots) { const w = (2 * Math.PI * leaves(r)) / total; put(r, a, a + w); a += w; }
  if (roots.length > 1) roots.forEach((r, i) => { const t = turn + (2 * Math.PI * (i + 0.5)) / roots.length; pos[r] = [MID[0] + RX * 0.3 * Math.cos(t), MID[1] + RY * 0.3 * Math.sin(t)]; }); /* separate networks */
  return pos;
}

/** Two cores above and below a row of points that hang on both. */
function between(near: Map<string, string[]>, a: string, b: string): Pos | null {
  const rest = [...near.keys()].filter((n) => n !== a && n !== b);
  if (rest.length < 2 || rest.some((n) => near.get(n)!.length !== 2 || near.get(n)!.some((m) => m !== a && m !== b))) return null;
  const pos: Pos = { [a]: [W / 2, 34], [b]: [W / 2, H - 40] }, half = Math.ceil(rest.length / 2), step = Math.min(110, (W / 2 - 60) / Math.max(1, half - 0.4));
  rest.forEach((n, i) => { const left = i < half, k = left ? half - i : i - half + 1; pos[n] = [W / 2 + (left ? -1 : 1) * (k * step - step * 0.4), H / 2]; });
  return pos;
}

/** A hub with many points on it: two columns, so every name has a line of its own. */
function columns(near: Map<string, string[]>, hub: string): Pos | null {
  const rest = near.get(hub)!, half = Math.ceil(rest.length / 2);
  if (rest.length < 10 || rest.length !== near.size - 1 || rest.some((n) => near.get(n)!.length > 1)) return null;
  return Object.fromEntries([[hub, [W / 2, H - 72] as Pt], /* low, so its own name is clear of the links */ ...rest.map((n, i) => { const left = i < half, k = left ? i : i - half, of = left ? half : rest.length - half; return [n, [W / 2 + (left ? -1 : 1) * 190, 26 + ((H - 56) * (k + 0.5)) / of] as Pt] as const; })]);
}

/** One closed loop, drawn as one. */
function loop(near: Map<string, string[]>): Pos | null {
  const names = [...near.keys()], order = [names[0]];
  if (names.length < 3 || names.some((n) => near.get(n)!.length !== 2)) return null;
  for (let n: string | undefined = names[0]; n; ) { n = near.get(n)!.find((m) => !order.includes(m)); if (n) order.push(n); }
  if (order.length !== names.length) return null;
  return Object.fromEntries(order.map((n, i) => { const t = (2 * Math.PI * i) / order.length - Math.PI / 2; return [n, [MID[0] + RX * 0.75 * Math.cos(t), MID[1] + RY * 0.9 * Math.sin(t)] as Pt]; }));
}

export function netLayout(edges: Edge[]): Pos {
  const near = around(edges), names = [...near.keys()], font = mapFont(names.length);
  if (names.length === 2) return { [names[0]]: [W * 0.27, MID[1]], [names[1]]: [W * 0.73, MID[1]] };
  const by = [...names].sort((a, b) => near.get(b)!.length - near.get(a)!.length);
  /* One starting point for every separate network on the map. */
  const roots: string[] = [], seen = new Set<string>();
  for (const n of by) if (!seen.has(n)) { roots.push(n); const q = [n]; seen.add(n); while (q.length) for (const m of near.get(q.pop()!)!) if (!seen.has(m)) { seen.add(m); q.push(m); } }
  let best: Pos = {}, low = Infinity;
  const look = (p: Pos | null) => { if (!p || low === 0) return; const c = faults(p, edges, low, true, font); if (c < low) { low = c; best = p; } };
  look(loop(near));
  const cols = columns(near, by[0]); /* its rows are closer than the usual spacing, which is fine as long as every name fits */
  if (cols && placeLabels(cols, edges, font).clashes === 0) return cols;
  if (by.length > 2) look(between(near, by[0], by[1]));
  for (const stagger of names.length > 10 ? [true, false] : [false, true]) for (let k = 0; k < 12; k++) look(rings(near, roots, (k * Math.PI) / 12 + 0.01, stagger));
  /* Small moves of one point at a time, always in the same order. */
  let seed = 7; const pick = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
  const until = Date.now() + 1500;
  for (let i = 0; low > 0 && i < 6000 && (i % 50 || Date.now() < until); i++) {
    const n = names[pick(names.length)], was = best[n];
    const at: Pt = pick(3) ? [was[0] + pick(121) - 60, was[1] + pick(81) - 40] : GRID[pick(GRID.length)];
    if (at[0] < 30 || at[0] > W - 30 || at[1] < 24 || at[1] > H - 30) continue;
    const p = { ...best, [n]: at }, c = faults(p, edges, low, true, font);
    if (c < low) { low = c; best = p; }
  }
  /* In the middle, if the names still fit there. */
  const xs = names.map((n) => best[n][0]), ys = names.map((n) => best[n][1]);
  const dx = MID[0] - (Math.min(...xs) + Math.max(...xs)) / 2, dy = MID[1] - (Math.min(...ys) + Math.max(...ys)) / 2;
  const moved = Object.fromEntries(names.map((n) => [n, [best[n][0] + dx, best[n][1] + dy] as Pt]));
  return faults(moved, edges, Infinity, true, font) <= low ? moved : best;
}
