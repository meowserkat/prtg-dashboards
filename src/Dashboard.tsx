import { Fragment, useState, type CSSProperties, type ReactNode } from "react";
import { RiArrowRightSLine } from "@remixicon/react";
import { EvilAreaChart } from "@/registry/charts/recharts-area-chart";
import { EvilRadialChart } from "@/registry/charts/recharts-radial-chart";
import { DetailDrawer } from "./DetailDrawer";
import { linksOf, RadioMap } from "./RadioMap";
import { Cell, STATUS } from "./status";
import { arrange, height, inOrder, style, type Tiles } from "./tiles";
import { useHistory } from "./history";
import { HIGHLIGHTS, ago, groupBy, onBoard, placeText, rank, sectionName, sectionsOf, splitCircuit, useStore, worst, type Item, type Section, type Shown, type Status } from "./store";

const TRAFFIC = { value: { label: "Mbit/s", colors: { light: ["#2563eb"], dark: ["#60a5fa"] } } };
const UPTIME = { up: { label: "Up", colors: { light: ["#15803d"], dark: ["#4ade80"] } } };

function Panel({ tile, title, note, area, lit, children }: { tile?: string; title: string; note?: ReactNode; area: string; /** Highlights the tile for this state. */ lit?: Status; children: ReactNode }) {
  const M = lit && STATUS[lit];
  return (
    <section className={`panel flex flex-col ${area}`} aria-label={title} data-tile={tile} data-lit={lit} style={M && ({ "--lit": M.color } as CSSProperties)}>
      <header className="mb-1.5 flex items-baseline justify-between gap-3">
        <h2 className="m-0 min-w-0 text-headline-semibold">{title}{M && <M.icon className="ms-1.5 inline-block size-4 align-[-2px]" style={{ color: M.color }} aria-label={M.label} />}</h2>
        {note && <span className="text-body-2-regular text-text-secondary tnum">{note}</span>}
      </header>
      <div className="body">{children}</div>
    </section>
  );
}

/** The two lines of the problems tile. An acknowledged sensor is still down, so it is never "All Clear" with one. */
export function headline(down: number, others: number, ack: number): [string, string] {
  const title = down ? `${down} Sensor${down > 1 ? "s" : ""} Down` : ack ? "Nothing New Is Down" : others ? "Nothing Is Down" : "All Clear";
  const look = others ? `${others}${down ? " more" : ""} need${others === 1 ? "s" : ""} a look` : down ? "Nothing else needs a look" : "";
  return [title, [look, ack && `${ack} acknowledged`].filter(Boolean).join(", ") || "Every active sensor is up"];
}

/** With `layout` and `frame` the admin page shows it with every tile in a frame to move it by. */
export function Dashboard({ layout, frame }: { layout?: Tiles; frame?: (key: string, at: Tiles) => ReactNode }) {
  const { items: listed, read, all, settings } = useStore();
  const items = onBoard(settings, listed);
  const [open, setOpen] = useState<Item | null>(null);
  const of = (s: Section) => items.filter((i) => i.section === s);
  /* Every DNS sensor on the board, whichever section it was added under. */
  const own = sectionsOf(settings).filter((s) => s.own && !s.off && items.some((i) => i.section === s.key));
  const dns = sectionsOf(settings).some((s) => s.key === "dns" && s.off) ? [] : items.filter((i) => i.type === "dns" || i.section === "dns");
  /** The worst state in a section that its settings let highlight the tile. */
  const lit = (key: Section, list = of(key)) => { const quiet = sectionsOf(settings).find((s) => s.key === key)?.quiet ?? []; return HIGHLIGHTS.find((h) => !quiet.includes(h) && list.some((i) => read(i).status === h)); };
  const name = (s: Section) => sectionName(settings, s);
  const upNote = (l: Item[]) => `${l.filter((i) => read(i).status === "up").length} of ${l.length} up`;

  const has = (s: Section) => items.some((i) => i.section === s);
  /* A sensor on the Network Map is often listed elsewhere too. That entry has the clearer name. */
  const byId = [...new Map([...of("net"), ...items.filter((i) => i.section !== "net")].map((i) => [i.id, i])).values()];
  const count = (list: Item[]) => {
    const n: Record<Status, number> = { up: 0, pause: 0, down: 0, warn: 0, ack: 0, unusual: 0 };
    list.forEach((i) => n[read(i).status]++);
    return n;
  };
  
  const problems = byId.map((i) => ({ i, r: read(i) })).filter((p) => ["down", "warn", "unusual"].includes(p.r.status))
    .sort((a, b) => rank(b.r.status) - rank(a.r.status) || (a.r.min ?? Infinity) - (b.r.min ?? Infinity) || 0);
  const down = problems.filter((p) => p.r.status === "down").length;
  const [title, look] = headline(down, problems.length - down, count(byId).ack);

  if (!items.length) return (
    <main className="px-5 py-24 text-center"><h1 className="m-0 text-title-1-semibold">Nothing on this dashboard yet</h1><p className="m-0 mt-2 text-body-regular text-text-secondary">Its sensors are added on the admin page.</p></main>
  );
  const cols = (...c: [boolean, number][]) => ({ "--cols": c.filter((x) => x[0]).map((x) => `minmax(0,${x[1]}fr)`).join(" ") }) as CSSProperties;
  const side = has("scada") || has("dc");
  /* Every tile this dashboard has, by the key its place is saved under. */
  const T: Record<string, ReactNode> = {
    problems: <section data-tile="problems" className="panel problems flex flex-col" aria-label="Current problems">
        <h1 className="m-0 text-title-2-semibold">{title}</h1>
        <p className="mt-0 mb-1.5 text-body-2-regular text-text-secondary">{look}</p>
        <ul className="plist m-0 flex list-none flex-col p-0" tabIndex={problems.length > 4 ? 0 : undefined} aria-label="Sensors that need a look">
          {problems.map(({ i, r }) => {
            const M = STATUS[r.status];
            return (
              <li key={i.uid}>
                <button type="button" className="row gap-2.5 px-1.5 py-[3px]" onClick={() => setOpen(i)}>
                  <M.icon className="size-4 shrink-0" style={{ color: M.color }} aria-label={M.label} />
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-body-2-medium">{i.label}{placeText(i) && <span className="font-normal text-text-secondary"> · {placeText(i)}</span>}</span>
                    <span className="block truncate text-[12px] leading-[15px] text-text-secondary">{r.msg}</span>
                  </span>
                  <span className="shrink-0 text-body-2-medium tnum">{ago(r.min)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>,
    mw: has("mw") && <MapPanel tile="mw" lit={lit("mw")} title={name("mw")} items={of("mw")} onOpen={setOpen} />,
    net: has("net") && <MapPanel tile="net" lit={lit("net")} title={name("net")} net items={of("net")} onOpen={setOpen} />,
    summary: settings.showSummary && <StatusTile tile="summary" title="This Dashboard’s Sensors" n={count(byId)} />,
    all: settings.showAll && <StatusTile tile="all" title="All PRTG Sensors" n={all} />,
    device: has("device") && (
      <Panel tile="device" lit={lit("device")} title={name("device")} area="" note={upNote(of("device"))}>
        <div className="places grid content-start gap-x-6">
          {groupBy(of("device")).map(({ list }) => {
            const place = placeText(list[0]);
            const w = worst(list.map((i) => read(i).status));
            const bad = list.filter((i) => read(i).status === w).length;
            return (
              <div key={place} className="border-t border-separator-border pt-0.5 pb-1">
                <div className="mb-0.5 flex items-baseline justify-between gap-2">
                  <h3 className="m-0 truncate text-body-semibold">{place || "No Location"}</h3>
                  <span className={`shrink-0 text-body-2-regular ${w === "up" ? "hidden sm:inline" : ""}`} style={{ color: w === "up" ? "var(--color-text-secondary)" : STATUS[w].color }}>{w === "up" ? "All Up" : `${bad} ${STATUS[w].label}`}</span>
                </div>
                <div className="flex flex-wrap gap-1">{list.map((i) => <Cell key={i.uid} item={i} onOpen={setOpen} />)}</div>
              </div>
            );
          })}
        </div>
      </Panel>
      ),
    wan: has("wan") && (
      <Panel tile="wan" lit={lit("wan")} title={name("wan")} area="" note="Last 24 hours">
        <div className="flex flex-col">
          {groupBy(of("wan")).map(({ place, list }) => {
            const ping = list.find((i) => i.type === "ping"), traffic = list.find((i) => i.type === "traffic");
            const w = worst(list.map((i) => read(i).status));
            const [site, isp] = splitCircuit(place);
            const M = STATUS[w];
            return (
              <button type="button" key={place} className="row gap-3 border-t border-separator-border py-0.5 leading-tight" style={{ borderRadius: 0 }} onClick={() => setOpen(list.find((i) => read(i).status === w) ?? list[0])}>
                <M.icon className="size-4 shrink-0" style={{ color: M.color }} aria-label={M.label} />
                <span className="min-w-0 flex-1"><span className="block truncate text-body-semibold">{site || isp}</span><span className="block truncate text-body-2-regular leading-4! text-text-secondary">{site && isp}</span></span>
                <span className="spark pointer-events-none hidden h-8 w-[24%] shrink-0 sm:block">
                  {traffic && <Spark item={traffic} />}
                </span>
                <span className="w-[104px] shrink-0 text-end whitespace-nowrap tnum"><span className="block text-body-medium">{traffic ? read(traffic).value : ""}</span><span className="block text-body-2-regular leading-4!" style={{ color: ping && read(ping).status !== "up" ? STATUS[read(ping).status].color : "var(--color-text-secondary)" }}>{ping ? `${read(ping).value} ping` : ""}</span></span>
                <RiArrowRightSLine className="size-4 shrink-0 text-text-tertiary" aria-hidden />
              </button>
            );
          })}
        </div>
      </Panel>
      ),
    ap: has("ap") && <Panel tile="ap" lit={lit("ap")} title={name("ap")} area="" note={upNote(of("ap"))}><Matrix items={of("ap")} onOpen={setOpen} /></Panel>,
    ups: has("ups") && <Panel tile="ups" lit={lit("ups")} title={name("ups")} area="" note={upNote(of("ups"))}><Matrix items={of("ups")} onOpen={setOpen} /></Panel>,
    scada: has("scada") && (
      <Panel tile="scada" lit={lit("scada")} title={name("scada")} area={has("dc") ? "" : "flex-1"} note={upNote(of("scada"))}>
        <div className="flex flex-wrap gap-1">{of("scada").map((i) => <Cell key={i.uid} item={i} onOpen={setOpen} />)}</div>
      </Panel>
      ),
    dc: has("dc") && (
      <Panel tile="dc" lit={lit("dc")} title={name("dc")} area="flex-1">
        <div className="flex flex-col gap-1">
          {groupBy(of("dc")).map(({ place, list }) => (
            <div key={place} className="flex items-center justify-between gap-2"><span className="truncate text-body-medium leading-5!">{place}</span><span className="flex shrink-0 gap-1">{list.map((i) => <Cell key={i.uid} item={i} onOpen={setOpen} />)}</span></div>
          ))}
        </div>
      </Panel>
      ),
    dns: dns.length > 0 && (
      <Panel tile="dns" lit={lit("dns", dns)} title={name("dns")} area="" note={`${dns.filter((i) => read(i).status === "up").length} of ${dns.length} resolving`}>
        <ul className="m-0 flex flex-1 list-none flex-col p-0">
          {dns.map((i) => {
            const r = read(i), M = STATUS[r.status];
            const word = r.status === "up" ? "Resolving" : r.status === "down" ? "Not resolving" : M.label;
            return (
              <li key={i.uid} className="border-t border-separator-border">
                <button type="button" className="row gap-2 py-0.5 text-start" onClick={() => setOpen(i)}>
                  <M.icon className="mt-0.5 size-4 shrink-0 self-start" style={{ color: M.color }} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-semibold break-words">{i.host || "DNS name not set"}</span>
                    <span className="block text-body-2-regular leading-4! text-text-secondary"><span style={{ color: M.color }}>{word}</span> on {placeText(i)}</span>
                  </span>
                  <span className="shrink-0 self-start text-body-2-regular tnum">{reading(r)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Panel>
      ),
    ...Object.fromEntries(own.map((s) => [s.key, <Panel tile={s.key} lit={lit(s.key)} title={s.label} area="" note={upNote(of(s.key))}>{s.layout === "list" ? <Readings items={of(s.key)} onOpen={setOpen} /> : <Matrix items={of(s.key)} onOpen={setOpen} />}</Panel>])),
  };
  const tiles = layout ?? settings.tiles;
  if (tiles) {
    const keys = Object.keys(T).filter((k) => T[k]), at = arrange(tiles, keys);
    return (
      <main className="tiles px-3 pt-2 pb-3" data-edit={!!frame || undefined}>
        <div className="canvas" style={{ "--h": `${height(at)}px` } as CSSProperties}>
          {/* In the editor the order stays the same, because a tile that moves in the page loses the pointer and the focus. */}
          {(frame ? keys : inOrder(at)).map((k) => { const s = style(at[k]); return <div key={k} className="tile" data-key={k} style={{ "--x": s.left, "--y": `${s.top}px`, "--w": s.width, "--th": `${s.height}px` } as CSSProperties}><div className="hold" inert={!!frame}>{T[k]}</div>{frame?.(k, at)}</div>; })}
        </div>
        <DetailDrawer item={open} onClose={() => setOpen(null)} />
      </main>
    );
  }
  /* The rows below the top one. Without a map, the first of them sits between the tiles at the top. */
  const mine = own.length > 0 && <div className="bown">
        {own.map((s) => <Fragment key={s.key}>{T[s.key]}</Fragment>)}
      </div>;
  const main = (has("device") || has("wan")) && <div className="brow" style={cols([has("device"), 8], [has("wan"), 4])}>
      {T.device}

      {T.wan}

      </div>;
  const last = (has("ap") || has("ups") || side || dns.length > 0) && <div className="blast">
      {(has("ap") || has("ups")) && <div className="bsub" style={{ ...cols([has("ap"), 5], [has("ups"), 3]), flexGrow: (has("ap") ? 5 : 0) + (has("ups") ? 3 : 0) }}>
      {T.ap}
      {T.ups}
      </div>}
      {(side || dns.length > 0) && <div className="bsub" style={{ ...cols([side, 2], [dns.length > 0, 2]), flexGrow: (side ? 2 : 0) + (dns.length ? 2 : 0) }}>
      {side && <div className="flex flex-col gap-2">
      {T.scada}
      {T.dc}
      </div>}
      {T.dns}
      </div>}
      </div>;
  const maps = Number(has("mw")) + Number(has("net"));
  const rows = (maps ? [main, last, mine] : [mine, main, last]).filter(Boolean);
  const mid = maps ? null : rows.shift();
  return (
    <main className="board px-3 pt-2 pb-3">
      <div className="btop" data-maps={maps} data-tiles={Number(settings.showSummary) + Number(settings.showAll)}>
      {T.problems}

      {T.mw}
      {T.net}

      {mid && <div className="bmid">{mid}</div>}
      {T.summary}
      {T.all}

      </div>
      {rows.map((row, k) => <Fragment key={k}>{row}</Fragment>)}
      <DetailDrawer item={open} onClose={() => setOpen(null)} />
    </main>
  );
}

function MapPanel({ tile, title, items, onOpen, net, lit }: { tile: string; title: string; lit?: Status; items: Item[]; onOpen: (i: Item) => void; net?: boolean }) {
  const { read } = useStore();
  const links = linksOf(items, read);
  return (
    <Panel tile={tile} lit={lit} title={title} area={net ? "bnet" : "bmap"} note={`${links.length} link${links.length === 1 ? "" : "s"}`}>
      <div className="mapbox hidden flex-1 items-center sm:flex"><RadioMap items={items} onOpen={onOpen} net={net} /></div>
      <ul className="m-0 list-none p-0 sm:hidden">
        {links.map((l) => { const M = STATUS[l.state], hit = [l.a, l.b].filter((i) => i !== undefined).sort((x, y) => rank(read(y).status) - rank(read(x).status))[0], w = read(hit).status; return (
          <li key={l.place} className="border-t border-separator-border"><button type="button" className="row min-h-11 gap-3 text-body-medium" onClick={() => onOpen(hit)}><M.icon className="size-4 shrink-0" style={{ color: M.color }} aria-label={M.label} /><span className="flex-1">{l.place}</span>{w !== "up" && <span className="text-body-2-regular text-text-secondary">{hit.label} {STATUS[w].label.toLowerCase()} {reading(read(hit))}</span>}</button></li>); })}
      </ul>
    </Panel>
  );
}

function Spark({ item }: { item: Item }) {
  const [s] = useHistory(item).list;
  if (!s) return null;
  return <EvilAreaChart data={s.data} config={TRAFFIC} animationType="none" className="h-8 w-full" chartProps={{ margin: { top: 2, bottom: 0, left: 0, right: 0 } }}><EvilAreaChart.Area dataKey="value" variant="gradient" strokeVariant="solid" strokeWidth={1.5} /></EvilAreaChart>;
}

/** The reading to show beside a status. A paused sensor has none, and "No data" says nothing next to "Down". */
const reading = (r: Shown) => (r.status === "up" || (r.status !== "pause" && r.value !== "No data") ? r.value : "");

/** Name, location and reading of each sensor, the ones with a problem first. */
function Readings({ items, onOpen }: { items: Item[]; onOpen: (i: Item) => void }) {
  const { read } = useStore();
  return (
    <ul className="readings m-0 list-none p-0" tabIndex={items.length > 8 ? 0 : undefined}>
      {[...items].sort((a, b) => rank(read(b).status) - rank(read(a).status)).map((i) => { const r = read(i), M = STATUS[r.status]; return (
        <li key={i.uid} className="border-t border-separator-border">
          <button type="button" className="row gap-2 py-1 text-body-2-regular" onClick={() => onOpen(i)}>
            <M.icon className="size-4 shrink-0" style={{ color: M.color }} aria-label={M.label} />
            <span className="min-w-0 flex-1 truncate"><span className="text-body-2-medium">{i.label}</span>{placeText(i) && <span className="text-text-secondary"> · {placeText(i)}</span>}</span>
            <span className="shrink-0 tnum">{r.status !== "up" && <span style={{ color: M.color }}>{M.label}</span>}{r.status !== "up" && reading(r) && " "}{reading(r)}</span>
          </button>
        </li>); })}
    </ul>
  );
}

function Matrix({ items, onOpen }: { items: Item[]; onOpen: (i: Item) => void }) {
  const groups = groupBy(items).length;
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-1.5">
      {groupBy(items).sort((a, b) => b.list.length - a.list.length).map(({ list }) => ({ place: placeText(list[0]), list })).map(({ place, list }) => (
        <div key={place} className="min-w-[60px]">
          {(place || groups > 1) && <h3 className="m-0 mb-0.5 truncate text-body-2-regular text-text-secondary">{place || "No Location"}</h3>}
          <div className="flex flex-wrap gap-1">{list.map((i) => <Cell key={i.uid} item={i} onOpen={onOpen} />)}</div>
        </div>
      ))}
    </div>
  );
}

function StatusTile({ tile, title, n }: { tile: string; title: string; n: Record<Status, number> }) {
  const active = Object.values(n).reduce((a, b) => a + b, 0) - n.pause;
  const pct = active ? Math.floor((n.up / active) * 1000) / 10 : 0;
  const r = 76, thick = 9;
  return (
    <Panel tile={tile} title={title} area="stat">
      <div className="relative mx-auto my-auto shrink-0" style={{ width: r * 2 + 4, height: r + 4 }}>
        <EvilRadialChart data={[{ name: "up", value: pct }]} config={UPTIME} nameKey="name" variant="semi" max={100} innerRadius={r - thick - 8} outerRadius={r} chartProps={{ cy: r + 2, margin: { top: 0, bottom: 0, left: 0, right: 0 } }} className="absolute inset-0 size-full">
          <EvilRadialChart.RadialBar dataKey="value" barSize={thick} cornerRadius={9} />
        </EvilRadialChart>
        <p className="absolute inset-x-0 bottom-0 m-0 text-center"><span className="block text-title-3-semibold tnum">{pct}%</span><span className="block text-[12px] leading-4 text-text-secondary">sensors up</span></p>
      </div>
      <dl className="m-0 grid grid-cols-2 gap-x-5 gap-y-1 pt-2">
        {(["down", "warn", "unusual", "ack", "pause", "up"] as Status[]).map((s) => {
          const M = STATUS[s];
          return (
            <div key={s} className="flex items-center justify-between gap-1">
              <dt className="flex min-w-0 items-center gap-1.5 text-body-2-regular text-text-secondary"><M.icon className="size-3.5 shrink-0" style={{ color: M.color }} aria-hidden /><span className="truncate">{s === "ack" ? "Ack’d" : M.label}</span></dt>
              <dd className="m-0 text-body-2-medium tnum">{n[s].toLocaleString("en-US")}</dd>
            </div>
          );
        })}
      </dl>
    </Panel>
  );
}
