import type { Tiles } from "./tiles";
import { HIGHLIGHTS, SECTIONS, placeOptional, type Dash, type Item, type OwnSection, type Spots, type SensorType } from "./store";

/* The exported file holds dashboards only: never the PRTG address, API key,
   admin password or certificates, because it is made from a list of known fields. */
const KIND = "prtg-dashboards", FORMAT = 1;
export type Loaded = Omit<Dash, "id">;

const str = (v: unknown, or = "") => (typeof v === "string" ? v : or);
const flag = (v: unknown, or: boolean) => (typeof v === "boolean" ? v : or);
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

function spots(v: unknown): Spots {
  const out: Spots = {};
  for (const map of ["mw", "net"] as const) {
    const at = v && typeof v === "object" ? (v as Record<string, unknown>)[map] : null;
    if (at && typeof at === "object") out[map] = Object.fromEntries(Object.entries(at).filter(([, p]) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) as Record<string, [number, number]>;
  }
  return out;
}

function tiles(v: unknown): Tiles {
  return Object.fromEntries(Object.entries(v as object).filter(([, s]) => Array.isArray(s) && s.length === 4 && s.every(Number.isInteger))) as Tiles;
}

/** Copies the known fields and nothing else, both ways. */
function known(d: Record<string, unknown>): Loaded {
  const items = list(d.items).map((i, n): Item => ({
    uid: `i${n + 1}`, section: str(i.section) as Item["section"], place: str(i.place), id: Number(i.id), label: str(i.label), type: str(i.type),
    ...(i.server ? { server: str(i.server) } : {}), ...(i.end ? { end: str(i.end) } : {}), ...(i.host ? { host: str(i.host) } : {}), ...(Array.isArray(i.sites) ? { sites: [str(i.sites[0]), str(i.sites[1])] as [string, string] } : {}),
  }));
  return {
    page: str(d.page), title: str(d.title), subtitle: str(d.subtitle), refresh: str(d.refresh, "60"), hold: str(d.hold, "0"),
    banner: flag(d.banner, true), sound: flag(d.sound, false), warnings: flag(d.warnings, false), showAll: flag(d.showAll, false), showSummary: flag(d.showSummary, true),
    sections: list(d.sections).map((s): OwnSection => ({ key: str(s.key), label: str(s.label), ...(s.layout === "grid" || s.layout === "list" ? { layout: s.layout } : {}), ...(s.off === true ? { off: true } : {}), ...(Array.isArray(s.quiet) ? { quiet: HIGHLIGHTS.filter((h) => (s.quiet as unknown[]).includes(h)) } : {}) })),
    ...(d.tiles && typeof d.tiles === "object" ? { tiles: tiles(d.tiles) } : {}), ...(d.spots ? { spots: spots(d.spots) } : {}), items, types: list(d.types).map((t): SensorType => ({ key: str(t.key), label: str(t.label) })),
  };
}

export const day = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const fileName = (l: Dash[], all: boolean) => `prtg-dashboards-${l.length === 1 ? l[0].page : all ? "all" : `${l.length}-dashboards`}-${day()}.json`;
export const toFile = (l: Dash[], version: string) => JSON.stringify({ kind: KIND, format: FORMAT, version, exported: new Date().toISOString(), dashboards: l.map((d) => known(d as unknown as Record<string, unknown>)) }, null, 1);

/** Reads an exported file, or throws with a reason written for the person importing it. */
export function fromFile(text: string): { dashboards: Loaded[]; exported: string } {
  let f: Record<string, unknown>;
  try { f = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new Error("This file is damaged or isn’t a dashboard export."); }
  if (!f || f.kind !== KIND) throw new Error("This isn’t a dashboard export from this app.");
  if (typeof f.format !== "number" || f.format > FORMAT) throw new Error("This file was made by a newer version. Update the app first.");
  const dashboards = list(f.dashboards).map(known);
  if (!dashboards.length) throw new Error("There are no dashboards in this file.");
  for (const d of dashboards) {
    const wrong = d.items.find((i) => (!(i.section in SECTIONS) && !d.sections?.some((s) => s.key === i.section)) || !Number.isInteger(i.id) || i.id < 1 || (!i.place.trim() && !placeOptional(i.section)) || !i.label.trim());
    if (!d.title.trim() || wrong) throw new Error(`“${d.title || "A dashboard"}” in this file has a sensor or title that can’t be read. Nothing was imported.`);
  }
  return { dashboards, exported: str(f.exported) };
}
