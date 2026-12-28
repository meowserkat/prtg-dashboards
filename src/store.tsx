import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "@/components/base/toast/toast";
import { ApiError, api, pretty } from "./api";
import { FILLS, type Tiles } from "./tiles";
import changes from "./changelog.json";

export type Status = "up" | "down" | "warn" | "ack" | "unusual" | "pause";
export type BuiltIn = "device" | "dc" | "scada" | "ups" | "wan" | "mw" | "net" | "ap" | "dns";
/** A built-in section, or the key of one the admin made. */
export type Section = BuiltIn | (string & {});
export type OwnSection = { key: string; label: string; layout?: "grid" | "list"; off?: boolean; /** States that don't highlight the tile. */ quiet?: Status[] };
/** The states that can highlight a section's tile, worst first. */
export const HIGHLIGHTS = ["down", "warn", "unusual", "pause"] as const satisfies Status[];
export type Item = { uid: string; section: Section; place: string; /** Only where the place is a location: the server it runs on. */ server?: string; id: number; label: string; type: string; end?: string; /** DNS sensors only: the name being looked up. */ host?: string; /** Network Map only: the location of each end, or "" when none was chosen. */ sites?: [string, string] };
export type SensorType = { key: string; label: string };
/** `page` is the dashboard's address: /<page>.html */
export type Settings = { page: string; title: string; subtitle: string; refresh: string; banner: boolean; sound: boolean; warnings: boolean; hold: string; /** Status tiles: the whole PRTG server, and this dashboard only. */ showAll: boolean; showSummary: boolean; /** Sections the admin made, and built-in ones renamed or removed. */ sections?: OwnSection[]; /** Where the admin put the points of the maps. A map without this arranges itself. */ spots?: Spots; /** Where the admin put the tiles. Without this the dashboard arranges itself. */ tiles?: Tiles };
export type Spots = Partial<Record<"mw" | "net", Record<string, [number, number]>>>;
export type Dash = Settings & { id: string; items: Item[]; types: SensorType[] };
export type Totals = Record<Status, number>;

/** What the server knows about one sensor. `since` is in Unix seconds, 0 or missing if unknown. */
export type Reading = { id: number; status: Status; value: string; message: string; name: string; device: string; type: string; /** The ID of its device. Admin page only. */ parent?: number; since?: number };
export type Shown = { status: Status; min: number | null; msg: string; value: string };
type Readings = Record<string, Reading>;

export const SECTIONS: Record<BuiltIn, { label: string }> = {
  device: { label: "Locations" },
  mw: { label: "Microwave Links" },
  net: { label: "Network Map" },
  wan: { label: "Internet Circuits" },
  ap: { label: "Access Points" },
  ups: { label: "UPS" },
  scada: { label: "SCADA" },
  dc: { label: "Domain Controllers" },
  dns: { label: "DNS Resolution" },
};

export type SectionInfo = { key: Section; label: string; builtIn?: string; own: boolean; off: boolean; layout: "grid" | "list"; quiet: Status[] };
/** Every section of a dashboard in the order it shows them, removed ones included. */
export function sectionsOf(s: Pick<Settings, "sections">): SectionInfo[] {
  const saved = s.sections ?? [];
  return [
    ...Object.entries(SECTIONS).map(([key, { label }]) => { const x = saved.find((o) => o.key === key); return { key, label: x?.label ?? label, builtIn: label, own: false, off: !!x?.off, layout: "grid" as const, quiet: x?.quiet ?? [] }; }),
    ...saved.filter((o) => !(o.key in SECTIONS)).map((o) => ({ key: o.key, label: o.label, own: true, off: !!o.off, layout: o.layout ?? "grid", quiet: o.quiet ?? [] })),
  ];
}
export const sectionName = (s: Pick<Settings, "sections">, key: Section) => sectionsOf(s).find((x) => x.key === key)?.label ?? key;

/** 24-hour time in the time zone of the computer showing the page. */
export const clock = (d: Date, seconds = false) => d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), hourCycle: "h23" });
export const zone = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "";

const RANK: Record<Status, number> = { down: 5, warn: 4, unusual: 3, ack: 2, pause: 1, up: 0 };
export const worst = (l: Status[]): Status => l.reduce<Status>((a, b) => (RANK[b] > RANK[a] ? b : a), "up");
export const rank = (s: Status) => RANK[s];

/** How long something has lasted, or "" when PRTG and the app don’t know. */
export function ago(min: number | null) {
  if (min === null) return "";
  if (min < 1) return "just now";
  if (min < 60) return `${min} min`;
  if (min < 1440) return `${Math.floor(min / 60)} h ${min % 60} min`;
  return `${Math.floor(min / 1440)} days`;
}

const NO_TOTALS: Totals = { up: 0, down: 0, warn: 0, ack: 0, unusual: 0, pause: 0 };
const DASH_DEFAULTS = { refresh: "60", banner: true, sound: false, warnings: false, hold: "0", showAll: false, showSummary: true };
const newId = () => "d" + Math.random().toString(36).slice(2, 8);

const reader = (readings: Readings) => (i: Item): Shown => {
  const r = readings[i.id];
  if (!r) return { status: "pause", min: null, msg: "No reading from PRTG yet", value: "No data" };
  return { status: r.status, min: r.since ? Math.max(0, Math.floor((Date.now() / 1000 - r.since) / 60)) : null, msg: r.message || "No message", value: pretty(r.value) || "No data" };
};

const RESERVED = ["admin", "api", "assets", "index", "login", "settings", "sidebar", "customize", "upgrade", "downloads"];
/** Why a page name can't be used, or "" if it can. */
export function pageProblem(page: string, others: string[]) {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(page)) return "Use lowercase letters, numbers and hyphens.";
  if (RESERVED.includes(page) || page.startsWith("admin-") || page.startsWith("comment-")) return "The app uses that name itself.";
  if (others.includes(page)) return "Another dashboard has that name.";
  return "";
}
export function nextPage(taken: string[]) { let n = 1; while (taken.includes(`dashboard${n}`)) n++; return `dashboard${n}`; }

export type CertInfo = { own: boolean; file?: string; names: string[]; issuer: string; expires: number; renews?: number; warning?: string };
export type AdminState = {
  version: string; rev: number; port: number; cert: CertInfo; dashboards: Dash[]; found: Readings | null;
  prtg: { host: string; port: number; https: boolean; pinned: boolean; hasKey: boolean; inUrl: boolean };
  status: { connected: boolean; problem: string; checked: number; sensors: number };
};
type BoardState = { dashboard: Dash; connected: boolean; problem?: string; checked: number; readings: Readings; all: Totals; nextIn: number; version: string; canOpen: boolean };

/* Both pages give their components the same view of one dashboard. */
type Store = {
  dash: Dash | undefined; items: Item[]; types: SensorType[]; settings: Settings; read: (i: Item) => Shown; all: Totals; dashboards: Dash[];
  setItems: (i: Item[]) => void; setTypes: (t: SensorType[]) => void; setSettings: (s: Settings) => void;
  /** Saves the sections, and with `items` the sensors in the same step. */ setSections: (s: OwnSection[], items?: Item[]) => void;
  /** Saves where the points of one map are, or with null lets it arrange itself. */ setSpots: (map: "mw" | "net", at: Record<string, [number, number]> | null) => void;
  /** The same for the tiles. */ setTiles: (t: Tiles | null) => void;
  addDashboard: (d: { page: string; title: string; subtitle: string }, from?: Dash) => string; removeDashboard: (id: string) => void;
  /** Saves at once and changes nothing if the server refuses. */ importDashboards: (f: (l: Dash[]) => Dash[]) => Promise<void>;
  canOpen: boolean; admin: AdminState | null; reload: () => Promise<void>; signOut: () => void;
};
const Ctx = createContext<Store | null>(null);
export const useStore = () => useContext(Ctx)!;
const never = () => { throw new Error("only on the admin page"); };
const BLANK: Settings = { ...DASH_DEFAULTS, page: "", title: "", subtitle: "" };

/** Every sensor PRTG has on one device, by name. */
export const onDevice = (found: Readings, device: number) => Object.values(found).filter((r) => device > 0 && r.parent === device).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
/** The dashboard's type that fits a PRTG sensor best: one named in PRTG's own type, then in the sensor's name. */
export function typeFor(r: Reading, types: SensorType[]): string {
  const words = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const named = (s: string, l: SensorType[]) => l.find((t) => words(t.label).trim() && words(s).includes(words(t.label)));
  /* A DNS type also puts the sensor in the DNS section, so a service that is only called DNS doesn't count. */
  return (named(r.type, types) ?? named(r.name, types.filter((t) => t.key !== "dns")) ?? types.find((t) => t.key === "generic") ?? types.find((t) => t.key !== "dns"))?.key ?? "generic";
}

/* ---- Dashboards ---- */

export type Link = { state: "loading" | "ok" | "prtg" | "server"; checked: number; left: number; refresh: () => Promise<void>; missing: boolean };

/** Reads one dashboard from the server and keeps it fresh. Old readings stay up when something fails. */
export function useBoard(page: string) {
  const [data, setData] = useState<BoardState | null>(null);
  const [state, setState] = useState<Link["state"]>("loading");
  const [missing, setMissing] = useState(false);
  const [due, setDue] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const busy = useRef(false);
  const load = async (fresh = false) => {
    if (busy.current) return;
    busy.current = true;
    let wait = 10;
    try {
      const b = await api<BoardState>(`/api/board?page=${encodeURIComponent(page)}${fresh ? "&fresh=1" : ""}`);
      const every = parseInt(b.dashboard.refresh) || 60;
      /* Ask just after the server has asked PRTG, so readings are never a whole cycle old. */
      wait = every <= 30 || b.nextIn > 0 ? Math.min(every, Math.max(5, b.nextIn + 2)) : every;
      if (every > 60) wait = every;
      setData(b); setMissing(false); setState(b.connected ? "ok" : "prtg");
      updated(b.version);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setMissing(true);
      setState("server");
    }
    busy.current = false;
    setDue(Date.now() + wait * 1000);
  };
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { if (now >= due) void load(); }, [now, due]);
  useEffect(() => { void load(); }, []);
  const link: Link = { state, checked: data?.checked ?? 0, left: Math.max(0, Math.ceil((due - now) / 1000)), refresh: () => load(true), missing };
  return { data, link, now };
}

/** Wall screens stay open for months, so they reload themselves after an update. */
function updated(server: string) {
  if (server === changes[0].version) return;
  try {
    if (sessionStorage.getItem("noc-reloaded") === server) return;
    sessionStorage.setItem("noc-reloaded", server);
    location.reload();
  } catch { /* without storage a reload could loop */ }
}

/** The sensors of a dashboard without those of removed sections. */
export function onBoard(s: Settings, items: Item[]) { const off = new Set(sectionsOf(s).filter((x) => x.off).map((x) => x.key)); return off.size ? items.filter((i) => !off.has(i.section)) : items; }

export function BoardStore({ data, children }: { data: BoardState; children: ReactNode }) {
  const v = useMemo<Store>(() => ({
    dash: data.dashboard, items: onBoard(data.dashboard, data.dashboard.items), types: data.dashboard.types, settings: data.dashboard, read: reader(data.readings), all: data.all, dashboards: [data.dashboard],
    setItems: never, setTypes: never, setSettings: never, setSections: never, setSpots: never, setTiles: never, addDashboard: never, removeDashboard: never, importDashboards: never, canOpen: data.canOpen, admin: null, reload: never, signOut: never,
  }), [data]);
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}

/* ---- Admin ---- */

export function AdminStore({ currentId, onSignedOut, children }: { currentId: string; onSignedOut: () => void; children: ReactNode }) {
  const [admin, setAdmin] = useState<AdminState | null>(null);
  const latest = useRef<AdminState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const unsaved = useRef(false), saving = useRef(false);
  const put = (s: AdminState) => { latest.current = s; setAdmin(s); };
  const fail = (e: unknown) => { if (e instanceof ApiError && e.status === 401) onSignedOut(); };

  const reload = async () => { try { const s = await api<AdminState>("/api/admin/state"); unsaved.current = false; put(s); } catch (e) { fail(e); if (!latest.current) setTimeout(reload, 3000); } };
  const save = async () => {
    if (saving.current || !latest.current) return;
    saving.current = true; unsaved.current = false;
    try {
      const { rev } = await api<{ rev: number }>("/api/admin/dashboards", "PUT", { rev: latest.current.rev, dashboards: latest.current.dashboards });
      put({ ...latest.current, rev });
      if (!unsaved.current) toast.success("Saved", { duration: 1800 });
    } catch (e) {
      fail(e);
      toast.error(`Not saved. ${(e as Error).message}`);
      if (e instanceof ApiError && e.status) await reload(); else { unsaved.current = true; timer.current = setTimeout(save, 5000); }
    }
    saving.current = false;
    if (unsaved.current) { clearTimeout(timer.current); timer.current = setTimeout(save, 400); }
  };
  const change = (f: (l: Dash[]) => Dash[]) => {
    if (!latest.current) return;
    put({ ...latest.current, dashboards: f(latest.current.dashboards) });
    unsaved.current = true; /* a short wait gathers typing into one save */
    clearTimeout(timer.current); timer.current = setTimeout(save, 400);
  };
  useEffect(() => {
    void reload();
    const poll = setInterval(async () => {
      if (unsaved.current || saving.current) return;
      try { const s = await api<AdminState>("/api/admin/state"); if (!unsaved.current && !saving.current) put(s); } catch (e) { fail(e); }
    }, 20_000);
    const leave = (e: BeforeUnloadEvent) => { if (unsaved.current || saving.current) e.preventDefault(); };
    addEventListener("beforeunload", leave);
    return () => { clearInterval(poll); removeEventListener("beforeunload", leave); };
  }, []);

  if (!admin) return null;
  const totals = { ...NO_TOTALS }; for (const r of Object.values(admin.found ?? {})) totals[r.status]++;
  const { dashboards } = admin, dash = dashboards.find((d) => d.id === currentId);
  const edit = (p: Partial<Dash>) => change((l) => l.map((d) => (d.id === currentId ? { ...d, ...p } : d)));
  const v: Store = {
    dash, items: dash?.items ?? [], types: dash?.types ?? [], settings: dash ?? BLANK, read: reader(admin.found ?? {}), all: totals, dashboards, admin, reload,
    setItems: (items) => edit({ items, ...(dash?.spots ? { spots: moveSpots(dash.spots, dash.items, items) } : {}) }), setTypes: (types) => edit({ types }), setSettings: (s) => edit(s), setSections: (sections, items) => edit(items ? { sections, items } : { sections }),
    setTiles: (tiles) => edit({ tiles: tiles ?? undefined }),
    setSpots: (map, at) => edit({ spots: { ...dash?.spots, [map]: at ?? undefined } }),
    addDashboard: (d, from) => { const id = newId(); change((l) => [...l, { ...DASH_DEFAULTS, items: [], types: dashboards[0].types, ...from, ...d, id }]); return id; },
    removeDashboard: (id) => change((l) => l.filter((d) => d.id !== id)),
    importDashboards: async (f) => {
      if (unsaved.current) { clearTimeout(timer.current); await save(); }
      if (saving.current || unsaved.current || !latest.current) throw new Error("Another change is still being saved. Try again.");
      saving.current = true;
      try {
        const list = f(latest.current.dashboards);
        const { rev } = await api<{ rev: number }>("/api/admin/dashboards", "PUT", { rev: latest.current.rev, dashboards: list });
        put({ ...latest.current, rev, dashboards: list });
      } catch (e) { fail(e); if (e instanceof ApiError && e.status === 409) void reload(); throw e; } finally { saving.current = false; }
    },
    canOpen: true, signOut: async () => { if (unsaved.current) { clearTimeout(timer.current); await save(); } await api("/api/logout", "POST").catch(() => {}); onSignedOut(); },
  };
  return <Ctx.Provider value={v}>{children}</Ctx.Provider>;
}

export function groupBy(items: Item[]) {
  const m = new Map<string, Item[]>(), key = (i: Item) => `${i.place}\n${i.server ?? ""}`;
  items.forEach((i) => m.set(key(i), [...(m.get(key(i)) ?? []), i]));
  return [...m.values()].map((list) => ({ place: list[0].place, list }));
}

/* Places come in three kinds. Locations are shared by every section that has them,
   including the site of an internet circuit and both ends of a microwave link. */
export type PlaceKind = "location" | "server" | "link";
export const kindOf = (s: Section): PlaceKind => (s === "mw" || s === "net" ? "link" : s === "dc" || s === "dns" ? "server" : "location");
/** The two ends of a link, from its name. */
export const linkName = (a: string, b: string) => `${a} ↔ ${b}`;
export function linkEnds(place: string): [string, string] { const at = place.indexOf(" ↔ "); return at < 0 ? [place, ""] : [place.slice(0, at), place.slice(at + 3)]; }
/** The sensors at the two ends of a link. One saved without an end, as older versions did, fills an end that is free. */
export function radios(list: Item[]): { a?: Item; b?: Item } {
  const loose = list.filter((i) => !i.end), a = list.find((i) => i.end === "A") ?? loose.shift();
  return { a, b: list.find((i) => i.end === "B") ?? loose.shift() };
}
/** A circuit is "Site – Provider", or "– Provider" when it has no location. */
export const circuitName = (site: string, provider: string) => (provider ? `${site} – ${provider}`.trim() : site);
export function splitCircuit(place: string): [string, string] { if (place.startsWith("– ")) return ["", place.slice(2)]; const at = place.indexOf(" – "); return at < 0 ? [place, ""] : [place.slice(0, at), place.slice(at + 3)]; }
/** A sensor's server and place as people read them, or "" without either. */
export const placeText = (i: Item) => [i.server, i.place.replace(/^– /, "")].filter(Boolean).join(", ");
export const placeOptional = (s: Section) => kindOf(s) === "location";
/** Sections whose sensors can name a server as well as a location. */
export const takesServer = (s: Section) => kindOf(s) === "location" && s !== "wan";
/** Turns a location that is really a server into one, or null when something needs it as a location. */
export function makeServer(items: Item[], name: string): Item[] | null {
  if (items.some((i) => i.sites?.includes(name) || (locationsIn(i).includes(name) && (!takesServer(i.section) || i.server)))) return null;
  return items.map((i) => (locationsIn(i).includes(name) ? { ...i, place: "", server: name } : i));
}
/** A point that gets a new name stays where the admin put it. */
function moveSpots(spots: Spots, before: Item[], after: Item[]): Spots {
  const ends = (i: Item) => (i.section === "mw" ? [i.label] : linkEnds(i.place)), now = new Map(after.map((i) => [i.uid, i])), next: Spots = { ...spots };
  for (const map of ["mw", "net"] as const) {
    if (!spots[map]) continue;
    const used = new Set(after.filter((i) => i.section === map).flatMap(ends)), at = { ...spots[map] };
    for (const i of before) { const to = i.section === map && now.get(i.uid); if (to && to.section === map) ends(i).forEach((n, k) => { const m = ends(to)[k]; if (n !== m && at[n] && !used.has(n) && !at[m]) { at[m] = at[n]; delete at[n]; } }); }
    next[map] = at;
  }
  return next;
}
/** The locations one sensor belongs to: none for servers. */
export function locationsIn(i: Item): string[] {
  if (i.section === "mw") return [i.label];
  if (i.section === "wan") return [splitCircuit(i.place)[0]];
  return kindOf(i.section) === "location" ? [i.place] : [];
}
export function placesOf(items: Item[], kind: PlaceKind): string[] {
  const all = kind === "location" ? items.flatMap(locationsIn) : items.filter((i) => kindOf(i.section) === kind).map((i) => i.place);
  return [...new Set(all.filter(Boolean))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}
const siteEnds = (i: Item, f: (s: string) => string): [string, string] => [f(i.sites![0]), f(i.sites![1])];
/** Renames a location in every section. Links and circuits that name it follow. */
export function renamePlace(items: Item[], from: string, to: string): Item[] {
  const links = new Map(groupBy(items.filter((i) => i.section === "mw")).filter((g) => g.list.some((i) => i.label === from)).map((g) => {
    const [a, b] = linkEnds(g.place).map((n) => (n === from ? to : n));
    return [g.place, b ? linkName(a, b) : g.place];
  }));
  return items.map((i) => {
    if (i.sites) return { ...i, sites: siteEnds(i, (s) => (s === from ? to : s)) };
    if (i.section === "mw") return links.has(i.place) ? { ...i, place: links.get(i.place)!, label: i.label === from ? to : i.label } : i;
    if (!locationsIn(i).includes(from)) return i;
    return { ...i, place: i.section === "wan" ? circuitName(to, splitCircuit(i.place)[1]) : to };
  });
}
/** Removes a location's sensors, and the whole of any link that ends there. */
export function removePlace(items: Item[], name: string): Item[] {
  const links = new Set(items.filter((i) => i.section === "mw" && i.label === name).map((i) => i.place));
  return items.filter((i) => (i.section === "mw" ? !links.has(i.place) : !locationsIn(i).includes(name))).map((i) => (i.sites ? { ...i, sites: siteEnds(i, (s) => (s === name ? "" : s)) } : i));
}

/** Saves an arrangement of the tiles. Tiles that are switched off for now keep their place. */
export function usePutTiles() {
  const { settings, setTiles } = useStore();
  return (t: Tiles | null) => { const known = new Set([...FILLS, ...sectionsOf(settings).map((s) => s.key)]); setTiles(t && Object.fromEntries(Object.entries({ ...settings.tiles, ...t }).filter(([k]) => known.has(k)))); };
}
