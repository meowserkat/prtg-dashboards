import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { RiAddLine, RiHome4Line, RiSubtractLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { H, W, isHub, layout, placeLabels, settle, type Pos, type Pt } from "./mapLayout";
import { mapFont, netLayout } from "./netLayout";
import { STATUS } from "./status";
import { groupBy, linkEnds, useStore, worst, type Item, type Status } from "./store";

/* Working out a clear map can take seconds, so each screen keeps the result until the links change. */
function savedLayout(key: string, edges: [string, string][], make: typeof layout): ReturnType<typeof layout> {
  try { const s = JSON.parse(localStorage.getItem("noc-map") ?? "{}"); if (s[key]) return s[key]; } catch { /* work it out again */ }
  const pos = make(edges);
  try { const s = JSON.parse(localStorage.getItem("noc-map") ?? "{}"); localStorage.setItem("noc-map", JSON.stringify({ ...Object.fromEntries(Object.entries(s).slice(-9)), [key]: pos })); } catch { /* storage may be blocked */ }
  return pos;
}

/** Down only when both ends are down; one end down is a warning. */
export function linkState(a: Status, b: Status): Status {
  if (a === b) return a;
  const w = worst([a, b]);
  return w === "down" ? "warn" : w;
}

/** A link and what is known about each end. On the Network Map one end may have no sensor. */
export function linksOf(items: Item[], read: (i: Item) => { status: Status }) {
  return groupBy(items).filter((g) => g.list.length > 1 || g.list[0].section === "net").map(({ place, list }) => {
    const net = list[0].section === "net", a = net ? list.find((i) => i.end !== "B") : list[0], b = net ? list.find((i) => i.end === "B") : list[list.length - 1];
    const [na, nb] = net ? linkEnds(place) : [a!.label, b!.label];
    const sa = a && read(a).status, sb = b && read(b).status;
    return { place, na, nb, a, b, sa, sb, state: sa && sb ? linkState(sa, sb) : (sa ?? sb)! };
  });
}

const HOME_VIEW = { k: 1, x: 0, y: 0 }, MAX = 8;
type View = typeof HOME_VIEW;
/** Zooms around one point, and keeps the map from leaving the tile. */
function look(v: View, k: number, [px, py]: Pt = [W / 2, H / 2], dx = 0, dy = 0): View {
  const to = Math.min(MAX, Math.max(1, k)), f = to / v.k, slack = 0.4;
  const hold = (n: number, size: number) => Math.min(size * slack, Math.max(size - size * to - size * slack, n));
  if (to === 1 && v.k > 1 && !dx && !dy) return HOME_VIEW;
  return { k: to, x: hold(px - (px - v.x) * f + dx, W), y: hold(py - (py - v.y) * f + dy, H) };
}

/** Draws the microwave links, or with `net` the links of the Network Map.
 *  It zooms and pans, and with `onMove` the admin can drag its points too. */
export function RadioMap({ items, onOpen, net = false, onMove }: { items: Item[]; onOpen: (i: Item) => void; net?: boolean; onMove?: (at: Pos) => void }) {
  const { read, settings } = useStore();
  const [view, setView] = useState(HOME_VIEW), [held, setHeld] = useState<{ n: string; at: Pt } | null>(null), [panning, setPanning] = useState(false);
  const from = useRef<{ x: number; y: number; at: Pt; moved: boolean } | null>(null);
  const ref = useRef<SVGSVGElement>(null), group = useRef<SVGGElement>(null);
  const zoom = useRef(1); zoom.current = view.k;
  const [scale, setScale] = useState(1); /* keeps labels readable when the map is drawn small */
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => { if (el.clientWidth) setScale(760 / Math.min(el.clientWidth, (el.clientHeight * 760) / 345)); });
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const links = linksOf(items, read);
  const pairs = JSON.stringify(links.map((l) => [l.na, l.nb])), key = (net ? "net" : "") + pairs;
  const edges = useMemo(() => JSON.parse(pairs) as [string, string][], [pairs]);
  const spots = JSON.stringify(settings.spots?.[net ? "net" : "mw"] ?? null);
  const home = useMemo<Pos>(() => { const at = JSON.parse(spots) as Pos | null; return at ? settle(at, edges, net ? mapFont(new Set(edges.flat()).size) : undefined) : savedLayout(key, edges, net ? netLayout : layout); }, [key, spots]);
  const pos = held && home[held.n] ? { ...home, [held.n]: held.at } : home;
  const fs = Math.min(net ? mapFont(Object.keys(pos).length) : 19, Math.max(14, 12.5 * scale));
  const { labels } = placeLabels(pos, edges, fs);
  const names = Object.keys(pos);

  /** Where the pointer is, in the units of the tile, or with `group` in those of the zoomed map. */
  const spot = (e: { clientX: number; clientY: number }, on: SVGGraphicsElement = ref.current!): Pt => { const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(on.getScreenCTM()!.inverse()); return [p.x, p.y]; };
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const wheel = (e: WheelEvent) => { if (onMove && zoom.current === 1 && e.deltaY > 0) return; /* the admin page scrolls on */ e.preventDefault(); const at = spot(e); setView((v) => look(v, v.k * Math.exp(-Math.max(-120, Math.min(120, e.deltaMode ? e.deltaY * 30 : e.deltaY)) / 400), at)); };
    el.addEventListener("wheel", wheel, { passive: false }); /* React's own wheel events can't stop the page from scrolling */
    return () => el.removeEventListener("wheel", wheel);
  }, [!onMove]);
  /* A press that doesn't move is a click on a link, so the pointer is only captured once it moves. */
  const pan = {
    onPointerDown: (e: PointerEvent) => { if (e.button === 0) from.current = { x: e.clientX, y: e.clientY, at: spot(e), moved: false }; },
    onPointerMove: (e: PointerEvent) => {
      const f = from.current; if (!f) return;
      if (!f.moved && Math.hypot(e.clientX - f.x, e.clientY - f.y) < 4) return;
      if (!f.moved) { f.moved = true; ref.current!.setPointerCapture(e.pointerId); setPanning(true); }
      const at = spot(e), dx = at[0] - f.at[0], dy = at[1] - f.at[1]; f.at = at;
      setView((v) => look(v, v.k, undefined, dx, dy));
    },
    onPointerUp: () => { from.current = null; setPanning(false); }, onPointerCancel: () => { from.current = null; setPanning(false); },
  };
  const inside = ([x, y]: Pt): Pt => [Math.round(Math.min(W - 24, Math.max(24, x))), Math.round(Math.min(H - 30, Math.max(24, y)))];
  const drag = (n: string) => ({
    onPointerDown: (e: PointerEvent) => { if (e.button !== 0) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); setHeld({ n, at: home[n] }); },
    onPointerMove: (e: PointerEvent) => { if (held?.n === n) setHeld({ n, at: inside(spot(e, group.current!)) }); },
    onPointerUp: () => { if (held?.n === n && String(held.at) !== String(home[n])) onMove!({ ...home, [n]: held.at }); setHeld(null); },
    onPointerCancel: () => setHeld(null),
    onKeyDown: (e: KeyboardEvent) => { const d = ({ ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] } as Record<string, Pt>)[e.key]; if (d) { e.preventDefault(); onMove!({ ...home, [n]: inside([home[n][0] + d[0], home[n][1] + d[1]]) }); } },
  });
  return (
    <>
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className={`map block w-full ${panning ? "cursor-grabbing" : "cursor-grab"}`} style={{ touchAction: view.k > 1 ? "none" : undefined }} role="group" aria-label={net ? "Links between network points" : "Microwave links between sites"} {...pan}>
      <g ref={group} transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
      {links.map((l) => {
        const [x1, y1] = pos[l.na], [x2, y2] = pos[l.nb];
        const bad = l.state !== "up";
        const bads = [l.sa !== "up" ? l.a : null, l.sb !== "up" ? l.b : null].filter(Boolean) as Item[];
        const target = bads[0] ?? l.a ?? l.b!;
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        const M = STATUS[l.state];
        return (
          <g key={l.place} className="node cursor-pointer" role="button" tabIndex={0} aria-label={`${l.place}: ${bad ? M.label : "Up"}`}
            onClick={() => onOpen(target)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(target); } }}>
            <title>{l.place}: {bad ? bads.map((b) => `${b.label} ${net ? "" : "radio "}${STATUS[read(b).status].label.toLowerCase()}`).join(", ") : l.a && l.b ? "both ends up" : "up"}</title>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth="18" />
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={bad ? M.color : "var(--st-up)"} strokeOpacity={bad ? 1 : 0.38} strokeWidth={bad ? 4 : 2} strokeLinecap="round" />
            {!bad && <line className="flow" x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--st-up)" strokeWidth="2.5" strokeLinecap="round" />}
            {bad && <g transform={`translate(${mx},${my})`}><circle r="12" fill="var(--st-warn-fill)" /><text textAnchor="middle" y="6" fontSize="17" fontWeight="700" fill="#231500">!</text></g>}
          </g>
        );
      })}
      {names.map((n) => {
        const [x, y] = pos[n], big = isHub(n, edges), t = labels[n];
        const down = links.some((l) => (l.na === n && l.sa === "down") || (l.nb === n && l.sb === "down"));
        return (
          <g key={n} pointerEvents={onMove ? "all" : "none"} {...(onMove ? { className: "node cursor-move", tabIndex: 0, role: "button", "aria-label": `Move ${n}`, style: { touchAction: "none" }, ...drag(n) } : {})}>
            {onMove && <circle cx={x} cy={y} r="22" fill="transparent" />}
            <circle cx={x} cy={y} r={big ? 13 : 8} fill="var(--color-background-primary-default)" stroke={down ? "var(--st-down)" : "var(--color-text-primary)"} strokeWidth={big ? 5 : 3} />
            <text x={t.x} y={t.y} textAnchor={t.anchor} fontSize={big ? fs + 2 : fs} fontWeight={big ? 600 : 500} fill="var(--color-text-primary)" stroke="var(--color-background-primary-default)" strokeWidth="5" paintOrder="stroke" strokeLinejoin="round">{n}</text>
          </g>
        );
      })}
      </g>
    </svg>
      <div className="mapkeys">
        <Button size="small" variant="secondary" iconOnly leadingIcon={RiAddLine} aria-label="Zoom in" disabled={view.k >= MAX} onClick={() => setView((v) => look(v, v.k * 1.5))} />
        <Button size="small" variant="secondary" iconOnly leadingIcon={RiSubtractLine} aria-label="Zoom out" disabled={view.k <= 1} onClick={() => setView((v) => look(v, v.k / 1.5))} />
        <Button size="small" variant="secondary" iconOnly leadingIcon={RiHome4Line} aria-label="Reset the view" disabled={view === HOME_VIEW} onClick={() => setView(HOME_VIEW)} />
      </div>
    </>
  );
}
