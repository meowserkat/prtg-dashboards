/* Where the tiles of an arranged dashboard sit: 48 columns across, and steps of
 * 8 pixels down. Tiles never overlap, and they move up when there is room above,
 * so a section that is removed or empty leaves no hole. */
export type Spot = [x: number, y: number, w: number, h: number];
export type Tiles = Record<string, Spot>;
export const COLS = 48, STEP = 8, GAP = 8, MIN_W = 6, MIN_H = 7;

const hit = (a: Spot, b: Spot) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];
/** Top to bottom, then left to right: also the order on a phone. */
export const inOrder = (t: Tiles) => Object.keys(t).sort((a, b) => t[a][1] - t[b][1] || t[a][0] - t[b][0]);

function rise(t: Tiles, first?: string): Tiles {
  const out: Tiles = {}, set: Spot[] = [];
  for (const k of inOrder(t).sort((a, b) => t[a][1] - t[b][1] || Number(b === first) - Number(a === first) || t[a][0] - t[b][0])) {
    const s: Spot = [...t[k]];
    while (set.some((o) => hit(o, s))) s[1]++;
    while (s[1] > 0 && !set.some((o) => hit(o, [s[0], s[1] - 1, s[2], s[3]]))) s[1]--;
    set.push(s); out[k] = s;
  }
  return out;
}

/** The layout after one tile is put somewhere or resized. The others make room. */
export function place(t: Tiles, key: string, to: Spot): Tiles {
  const w = Math.min(COLS, Math.max(MIN_W, to[2])), me: Spot = [Math.min(COLS - w, Math.max(0, to[0])), Math.max(0, to[1]), w, Math.max(MIN_H, to[3])];
  const next: Tiles = { ...t, [key]: me };
  for (const k of inOrder(t)) {
    if (k === key || !hit(next[k], me)) continue;
    const s = next[k], up: Spot = [s[0], me[1] - s[3], s[2], s[3]];
    /* A tile that fits above goes there, which lets two tiles trade places. */
    if (up[1] >= 0 && !Object.keys(next).some((o) => o !== k && hit(next[o], up))) next[k] = up;
    else next[k] = [s[0], me[1] + me[3], s[2], s[3]];
  }
  return rise(next, key);
}

/** The saved layout for the tiles there are now. New ones go to the bottom. */
export function arrange(saved: Tiles, keys: string[]): Tiles {
  const t: Tiles = {};
  for (const k of keys) if (saved[k]) t[k] = saved[k];
  let y = Math.max(0, ...Object.values(t).map((s) => s[1] + s[3])), x = 0;
  for (const k of keys) if (!t[k]) { t[k] = [x, y, 16, k === "mw" || k === "net" ? 36 : 28]; x += 16; if (x >= COLS) { x = 0; y += 36; } }
  return rise(t);
}
export const height = (t: Tiles) => Math.max(0, ...Object.values(t).map((s) => s[1] + s[3])) * STEP - GAP;
/** Reads off a layout from tiles as they are drawn. */
export const measured = (r: { left: number; top: number; width: number; height: number }, full: number): Spot => {
  const col = (full + GAP) / COLS, x = Math.min(COLS - MIN_W, Math.max(0, Math.round(r.left / col)));
  return [x, Math.round(r.top / STEP), Math.min(COLS - x, Math.max(MIN_W, Math.round((r.left + r.width + GAP) / col) - x)), Math.max(MIN_H, Math.ceil((r.height + GAP) / STEP))];
};
export const style = ([x, y, w, h]: Spot) => ({ left: `calc(${x / COLS} * (100% + ${GAP}px))`, top: y * STEP, width: `calc(${w / COLS} * (100% + ${GAP}px) - ${GAP}px)`, height: h * STEP - GAP });

/* These fill whatever height they get, so their content says nothing about the height they need. */
export const FILLS = ["problems", "mw", "net", "summary", "all"];

export type Edge = "move" | "e" | "w" | "s" | "se";
/** A tile after dragging it, or one of its edges, by some columns and steps. */
export function turned([x, y, w, h]: Spot, edge: Edge, dx: number, dy: number): Spot {
  if (edge === "move") return [x + dx, y + dy, w, h];
  if (edge === "w") { const d = Math.max(-x, Math.min(w - MIN_W, dx)); return [x + d, y, w - d, h]; }
  return [x, y, edge === "s" ? w : Math.min(COLS - x, w + dx), edge === "e" ? h : h + dy];
}

/** Reads the layout off a dashboard that arranges itself, drawn inside `stage` at some scale. */
export function readTiles(stage: HTMLElement, scale = 1): Tiles {
  const main = stage.querySelector<HTMLElement>("main")!, o = main.getBoundingClientRect(), css = getComputedStyle(main);
  const left = o.left + parseFloat(css.paddingLeft) * scale, top = o.top + parseFloat(css.paddingTop) * scale, full = main.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
  const all = [...main.querySelectorAll<HTMLElement>("[data-tile]")], keys = all.map((e) => e.dataset.tile!);
  if (window.innerWidth < 1280) return arrange({}, keys); /* a small window shows them stacked */
  return arrange(Object.fromEntries(all.map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.tile!, measured({ left: (r.left - left) / scale, top: (r.top - top) / scale, width: r.width / scale, height: r.height / scale }, full)]; })), keys);
}
