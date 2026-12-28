/* Places the sites of the microwave map so that links don't cross, no site
 * sits on someone else's link, and names stay off the lines. Known sites start
 * from a hand-made arrangement. Sites only move when a rule is broken, and
 * sites with a single link move first because they are free to go anywhere. */
export type Pt = [number, number];
export type Label = { x: number; y: number; anchor: "start" | "middle" | "end" };
export type Pos = Record<string, Pt>;
export type Edge = [string, string];
type Box = [number, number, number, number];
export const W = 760, H = 345;
const CLEAR = 28; /* least distance between a site and a link that isn't its own */
const FONT = 19; /* largest label size the map uses, so smaller ones fit too */

export const HOME: Pos = {
  "Headquarters": [170, 200], "Warehouse": [400, 200], "Store 1": [285, 70], "Store 2": [600, 120],
};

const side = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
export const linksCross = (a: Pt, b: Pt, c: Pt, d: Pt) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
function distToLine(p: Pt, a: Pt, b: Pt) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
/** Does the line a-b pass through the box? */
function lineHits(b: Box, a: Pt, c: Pt) {
  let t0 = 0, t1 = 1; const dx = c[0] - a[0], dy = c[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - b[0]], [dx, b[2] - a[0]], [-dy, a[1] - b[1]], [dy, b[3] - a[1]]]) {
    if (p === 0) { if (q < 0) return false; } else { const r = q / p; if (p < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r); if (t0 > t1) return false; }
  }
  return true;
}
const degree = (n: string, edges: Edge[]) => edges.reduce((c, e) => c + (e[0] === n || e[1] === n ? 1 : 0), 0);
export const isHub = (n: string, edges: Edge[]) => degree(n, edges) > 3;

export function countCrossings(pos: Pos, edges: Edge[]) {
  let n = 0;
  for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) {
    const [a, b] = edges[i], [c, d] = edges[j];
    if (a !== c && a !== d && b !== c && b !== d && linksCross(pos[a], pos[b], pos[c], pos[d])) n++;
  }
  return n;
}

/** Puts each name on the side of its site where no link or other name is. */
export function placeLabels(pos: Pos, edges: Edge[], font: number) {
  const names = Object.keys(pos), done: Box[] = [], labels: Record<string, Label> = {};
  let clashes = 0;
  for (const n of names.map((m) => [m, degree(m, edges)] as const).sort((a, b) => b[1] - a[1]).map((m) => m[0])) {
    const big = isHub(n, edges), fs = big ? font + 2 : font, r = big ? 17 : 12, w = n.length * fs * 0.57, [x, y] = pos[n];
    const lo = y + r + fs * 0.7, hi = y - r + 2;
    const opts: Label[] = [
      { x, y: y + r + fs, anchor: "middle" }, { x, y: y - r - 3, anchor: "middle" },
      { x: x + r + 3, y: y + fs * 0.35, anchor: "start" }, { x: x - r - 3, y: y + fs * 0.35, anchor: "end" },
      { x: x + r, y: lo, anchor: "start" }, { x: x - r, y: lo, anchor: "end" }, { x: x + r, y: hi, anchor: "start" }, { x: x - r, y: hi, anchor: "end" },
    ];
    let low = Infinity, box: Box = [0, 0, 0, 0];
    for (let i = 0; i < opts.length && low > 0.7; i++) {
      const o = opts[i], x0 = o.anchor === "start" ? o.x : o.anchor === "end" ? o.x - w : o.x - w / 2;
      const b: Box = [x0 - 2, o.y - fs * 0.85, x0 + w + 2, o.y + fs * 0.25];
      let c = i * 0.1;
      for (const e of edges) {
        const p = pos[e[0]], q = pos[e[1]], mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
        if (lineHits(b, p, q)) c += 10;
        if (mx > b[0] - 12 && mx < b[2] + 12 && my > b[1] - 12 && my < b[3] + 12) c += 0.9; /* room for the warning mark */
      }
      for (const d of done) if (b[0] < d[2] && b[2] > d[0] && b[1] < d[3] && b[3] > d[1]) c += 20;
      for (const m of names) if (m !== n && pos[m][0] > b[0] - 10 && pos[m][0] < b[2] + 10 && pos[m][1] > b[1] - 10 && pos[m][1] < b[3] + 10) c += 20;
      if (b[0] < 0 || b[2] > W || b[1] < 0 || b[3] > H) c += 50;
      if (c < low) { low = c; labels[n] = o; box = b; }
    }
    if (low >= 5) clashes++;
    done.push(box);
  }
  return { labels, clashes };
}

/** Broken rules, worst first. 0 means the map is clean. */
export function faults(pos: Pos, edges: Edge[], stop = Infinity, withNames = true, font = FONT) {
  let c = 1000 * countCrossings(pos, edges);
  if (c >= stop) return c;
  const names = Object.keys(pos);
  names.forEach((n, i) => {
    for (const [a, b] of edges) if (a !== n && b !== n) { const d = distToLine(pos[n], pos[a], pos[b]); if (d < CLEAR) c += 200 + 10 * (CLEAR - d); }
    for (const m of names.slice(i + 1)) { const d = Math.hypot(pos[n][0] - pos[m][0], pos[n][1] - pos[m][1]); if (d < 45) c += 100 + 5 * (45 - d); }
  });
  if (c >= stop || !withNames) return c; /* already worse than the best spot, so skip the slow part */
  return c + 60 * placeLabels(pos, edges, font).clashes;
}
/** Tie-breaker between clean spots: links of a similar, short length. */
const reach = (n: string, pos: Pos, edges: Edge[]) => edges.reduce((c, [a, b]) => (a === n || b === n ? c + Math.abs(Math.hypot(pos[a][0] - pos[b][0], pos[a][1] - pos[b][1]) - 120) * 0.05 : c), 0);

export const GRID: Pt[] = [];
for (let y = 30; y <= H - 40; y += 29) for (let x = 40; x <= W - 40; x += 34) GRID.push([x, y]);

export function layout(edges: Edge[]): Pos {
  const names = [...new Set(edges.flat())], pos: Pos = {};
  const until = Date.now() + 1500, late = () => Date.now() > until; /* a large map takes the best found by then, so the page doesn't freeze */
  names.forEach((n) => { if (HOME[n]) pos[n] = HOME[n]; });
  const start: Pos = {};
  /* Best spot for one site, preferring to stay near where it was. */
  const bestSpot = (n: string, stop = Infinity, stay = true, withNames = true) => {
    const own = edges.filter(([a, b]) => (a === n || pos[a]) && (b === n || pos[b])), was = pos[n];
    let at = was, low = stop;
    for (const g of GRID) {
      pos[n] = g;
      const near = reach(n, pos, own) + (stay && start[n] ? Math.hypot(g[0] - start[n][0], g[1] - start[n][1]) * 0.05 : 0);
      const c = faults(pos, own, low - near, withNames) + near;
      if (c < low) { low = c; at = g; }
    }
    if (was) pos[n] = was; else delete pos[n];
    return { at, low };
  };
  /* New sites, those linked to a placed site first. */
  const todo = names.filter((n) => !pos[n]);
  while (todo.length) {
    const k = Math.max(0, todo.findIndex((n) => edges.some(([a, b]) => (a === n && pos[b]) || (b === n && pos[a]))));
    const n = todo.splice(k, 1)[0];
    pos[n] = bestSpot(n, Infinity, true, !late()).at;
  }
  /* Then make the single move that helps most, until nothing is wrong. That
   * keeps the rest of the map where people are used to seeing it. */
  Object.assign(start, pos);
  const order = [...names].sort((a, b) => degree(a, edges) - degree(b, edges));
  let now = faults(pos, edges);
  for (let step = 0; now > 0 && step < 14 && !late(); step++) {
    let pick = "", at: Pt = [0, 0], low = now;
    for (const n of order) { if (late()) break; const s = bestSpot(n, low); if (s.low < low) { low = s.low; at = s.at; pick = n; } }
    if (!pick) break;
    pos[pick] = at; now = faults(pos, edges);
  }
  /* Rarely no single move helps. Then let every site resettle in turn, from a
   * few different orders, and keep the first clean map or else the best one. */
  if (now >= 200) {
    let best = { ...pos }, low = now;
    const hubsFirst = [...order].reverse();
    const tries: [string[], Pos][] = [[order, { ...pos }], [order, start], [hubsFirst, start], [names, start], [[...names].reverse(), start], [hubsFirst, best]];
    for (const withNames of [false, true]) for (const [turn, from] of tries) { /* ignoring names is quicker, so try that first */
      if (low < 200 || late()) break;
      Object.assign(pos, from); now = faults(pos, edges);
      for (let pass = 0; now >= 200 && pass < 4; pass++) for (const n of turn) { if (now < 200 || late()) break; pos[n] = bestSpot(n, Infinity, false, withNames).at; now = faults(pos, edges, Infinity, withNames); }
      now = faults(pos, edges);
      if (now < low) { low = now; best = { ...pos }; }
    }
    Object.assign(pos, best);
  }
  return pos;
}

/** Keeps the points the admin placed and finds a free spot for each new one. */
export function settle(saved: Pos, edges: Edge[], font = FONT): Pos {
  const names = [...new Set(edges.flat())], pos: Pos = {};
  for (const n of names) if (saved[n]) pos[n] = saved[n];
  for (const n of names) {
    if (pos[n]) continue;
    let low = Infinity, at: Pt = [W / 2, H / 2];
    const own = edges.filter(([a, b]) => (a === n || pos[a]) && (b === n || pos[b]));
    for (const g of GRID) { pos[n] = g; const near = reach(n, pos, own), c = faults(pos, own, low - near, true, font) + near; if (c < low) { low = c; at = g; } }
    pos[n] = at;
  }
  return pos;
}
