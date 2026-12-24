import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { H, W, isHub, layout, placeLabels } from "./mapLayout";
import { STATUS } from "./status";
import { groupBy, useStore, worst, type Item, type Status } from "./store";


/* Working out a clear map can take seconds, so each screen keeps the result until the links change. */
function savedLayout(key: string, edges: [string, string][]): ReturnType<typeof layout> {
  try { const s = JSON.parse(localStorage.getItem("noc-map") ?? "{}"); if (s[key]) return s[key]; } catch { /* work it out again */ }
  const pos = layout(edges);
  try { const s = JSON.parse(localStorage.getItem("noc-map") ?? "{}"); localStorage.setItem("noc-map", JSON.stringify({ ...Object.fromEntries(Object.entries(s).slice(-9)), [key]: pos })); } catch { /* storage may be blocked */ }
  return pos;
}

/** Down only when both ends are down; one end down is a warning. */
export function linkState(a: Status, b: Status): Status {
  if (a === b) return a;
  const w = worst([a, b]);
  return w === "down" ? "warn" : w;
}

export function RadioMap({ items, onOpen }: { items: Item[]; onOpen: (i: Item) => void }) {
  const { read } = useStore();
  const ref = useRef<SVGSVGElement>(null);
  const [scale, setScale] = useState(1); /* keeps labels readable when the map is drawn small */
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const ro = new ResizeObserver(() => { if (el.clientWidth) setScale(760 / Math.min(el.clientWidth, (el.clientHeight * 760) / 345)); });
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const fs = Math.min(19, Math.max(14, 12.5 * scale));
  const links = groupBy(items).filter((g) => g.list.length > 1).map(({ place, list }) => {
    const a = list[0], b = list[list.length - 1];
    const sa = read(a).status, sb = read(b).status;
    const state = linkState(sa, sb);
    return { place, a, b, sa, sb, state };
  });
  const key = JSON.stringify(links.map((l) => [l.a.label, l.b.label]));
  const edges = useMemo(() => JSON.parse(key) as [string, string][], [key]);
  const pos = useMemo(() => savedLayout(key, edges), [key]);
  const { labels } = placeLabels(pos, edges, fs);
  const names = Object.keys(pos);
  return (
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="block h-auto max-h-[300px] w-full" role="group" aria-label="Microwave links between sites">
      {links.map((l) => {
        const [x1, y1] = pos[l.a.label], [x2, y2] = pos[l.b.label];
        const bad = l.state !== "up";
        const bads = [l.sa !== "up" ? l.a : null, l.sb !== "up" ? l.b : null].filter(Boolean) as Item[];
        const target = bads[0] ?? l.a;
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        const M = STATUS[l.state];
        return (
          <g key={l.place} className="node cursor-pointer" role="button" tabIndex={0} aria-label={`${l.place}: ${bad ? M.label : "Up"}`}
            onClick={() => onOpen(target)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(target); } }}>
            <title>{l.place}: {bad ? bads.map((b) => `${b.label} radio ${STATUS[read(b).status].label.toLowerCase()}`).join(", ") : "both ends up"}</title>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth="18" />
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={bad ? M.color : "var(--st-up)"} strokeOpacity={bad ? 1 : 0.38} strokeWidth={bad ? 4 : 2} strokeLinecap="round" />
            {!bad && <line className="flow" x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--st-up)" strokeWidth="2.5" strokeLinecap="round" />}
            {bad && <g transform={`translate(${mx},${my})`}><circle r="12" fill="var(--st-warn-fill)" /><text textAnchor="middle" y="6" fontSize="17" fontWeight="700" fill="#231500">!</text></g>}
          </g>
        );
      })}
      {names.map((n) => {
        const [x, y] = pos[n], big = isHub(n, edges), t = labels[n];
        const down = links.some((l) => (l.a.label === n && l.sa === "down") || (l.b.label === n && l.sb === "down"));
        return (
          <g key={n} pointerEvents="none">
            <circle cx={x} cy={y} r={big ? 13 : 8} fill="var(--color-background-primary-default)" stroke={down ? "var(--st-down)" : "var(--color-text-primary)"} strokeWidth={big ? 5 : 3} />
            <text x={t.x} y={t.y} textAnchor={t.anchor} fontSize={big ? fs + 2 : fs} fontWeight={big ? 600 : 500} fill="var(--color-text-primary)" stroke="var(--color-background-primary-default)" strokeWidth="5" paintOrder="stroke" strokeLinejoin="round">{n}</text>
          </g>
        );
      })}
    </svg>
  );
}
