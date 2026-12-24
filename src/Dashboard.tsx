import { useState, type CSSProperties, type ReactNode } from "react";
import { RiArrowRightSLine } from "@remixicon/react";
import { EvilAreaChart } from "@/registry/charts/recharts-area-chart";
import { EvilRadialChart } from "@/registry/charts/recharts-radial-chart";
import { DetailDrawer } from "./DetailDrawer";
import { linkState, RadioMap } from "./RadioMap";
import { Cell, STATUS } from "./status";
import { useHistory } from "./history";
import { ago, groupBy, rank, splitCircuit, useStore, worst, type Item, type Section, type Status } from "./store";

const TRAFFIC = { value: { label: "Mbit/s", colors: { light: ["#2563eb"], dark: ["#60a5fa"] } } };
const UPTIME = { up: { label: "Up", colors: { light: ["#15803d"], dark: ["#4ade80"] } } };

function Panel({ title, note, area, children }: { title: string; note?: ReactNode; area: string; children: ReactNode }) {
  return (
    <section className={`panel flex flex-col ${area}`} aria-label={title}>
      <header className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="m-0 text-headline-semibold">{title}</h2>
        {note && <span className="text-body-2-regular text-text-secondary tnum">{note}</span>}
      </header>
      {children}
    </section>
  );
}

export function Dashboard() {
  const { items, read, all, settings } = useStore();
  const [open, setOpen] = useState<Item | null>(null);
  const of = (s: Section) => items.filter((i) => i.section === s);
  /* Every DNS sensor on the board, whichever section it was added under. */
  const dns = items.filter((i) => i.type === "dns" || i.section === "dns");
  const upNote = (l: Item[]) => `${l.filter((i) => read(i).status === "up").length} of ${l.length} up`;

  const has = (s: Section) => items.some((i) => i.section === s);
  const byId = [...new Map(items.map((i) => [i.id, i])).values()];
  const count = (list: Item[]) => {
    const n: Record<Status, number> = { up: 0, pause: 0, down: 0, warn: 0, ack: 0, unusual: 0 };
    list.forEach((i) => n[read(i).status]++);
    return n;
  };
  const both = settings.showAll && settings.showSummary;

  const problems = byId.map((i) => ({ i, r: read(i) })).filter((p) => ["down", "warn", "unusual"].includes(p.r.status))
    .sort((a, b) => rank(b.r.status) - rank(a.r.status) || (a.r.min ?? Infinity) - (b.r.min ?? Infinity) || 0);
  const down = problems.filter((p) => p.r.status === "down").length;

  if (!items.length) return (
    <main className="px-5 py-24 text-center"><h1 className="m-0 text-title-1-semibold">Nothing on this dashboard yet</h1><p className="m-0 mt-2 text-body-regular text-text-secondary">Its sensors are added on the admin page.</p></main>
  );
  const cols = (...c: [boolean, number][]) => ({ "--cols": c.filter((x) => x[0]).map((x) => `minmax(0,${x[1]}fr)`).join(" ") }) as CSSProperties;
  const side = has("scada") || has("dc");
  return (
    <main className="board p-3">
      <div className="brow" style={cols([true, 4], [has("mw"), 5], [settings.showSummary, 3], [settings.showAll, 3])}>
      <section className="panel problems flex flex-col" aria-label="Current problems">
        <h1 className="m-0 text-display-4-semibold">{down ? `${down} sensor${down > 1 ? "s" : ""} down` : problems.length ? "Nothing is down" : "All clear"}</h1>
        <p className="mt-1 mb-3 text-body-regular text-text-secondary">{problems.length === 0 ? "Every active sensor is up" : problems.length === down ? "Nothing else needs a look" : `${problems.length - down}${down ? " more" : ""} need${problems.length - down === 1 ? "s" : ""} a look`}{problems.length > 6 ? `, showing 6 of ${problems.length}` : ""}</p>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {problems.slice(0, 6).map(({ i, r }) => {
            const M = STATUS[r.status];
            return (
              <li key={i.uid}>
                <button type="button" className="row -mx-2 gap-3 px-2 py-1" style={{ width: "calc(100% + 16px)" }} onClick={() => setOpen(i)}>
                  <M.icon className="size-5 shrink-0" style={{ color: M.color }} aria-label={M.label} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body-semibold">{i.label}<span className="font-normal text-text-secondary"> · {i.place}</span></span>
                    <span className="block truncate text-body-2-regular text-text-secondary">{r.msg}</span>
                  </span>
                  <span className="shrink-0 text-body-medium tnum">{ago(r.min)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {has("mw") && (
      <Panel title="Microwave links" area="" note={`${groupBy(of("mw")).length} links`}>
        <div className="hidden flex-1 items-center sm:flex"><RadioMap items={of("mw")} onOpen={setOpen} /></div>
        <ul className="m-0 list-none p-0 sm:hidden">
          {groupBy(of("mw")).map(({ place, list }) => { const w = worst(list.map((i) => read(i).status)); const hit = list.find((i) => read(i).status === w)!; const M = STATUS[linkState(read(list[0]).status, read(list[list.length - 1]).status)]; return (
            <li key={place} className="border-t border-separator-border"><button type="button" className="row min-h-11 gap-3 text-body-medium" onClick={() => setOpen(hit)}><M.icon className="size-4 shrink-0" style={{ color: M.color }} aria-label={M.label} /><span className="flex-1">{place}</span>{w !== "up" && <span className="text-body-2-regular text-text-secondary">{hit.label} {STATUS[w].label.toLowerCase()}</span>}</button></li>); })}
        </ul>
      </Panel>
      )}

      {settings.showSummary && <StatusTile title="This dashboard’s sensors" n={count(byId)} small={both} />}
      {settings.showAll && <StatusTile title="All PRTG sensors" n={all} small={both} />}

      </div>
      {(has("device") || has("wan")) && <div className="brow" style={cols([has("device"), 8], [has("wan"), 4])}>
      {has("device") && (
      <Panel title="Locations" area="" note={upNote(of("device"))}>
        <div className="grid flex-1 grid-cols-2 content-between gap-x-6 gap-y-1 xl:grid-cols-4">
          {groupBy(of("device")).map(({ place, list }) => {
            const w = worst(list.map((i) => read(i).status));
            const bad = list.filter((i) => read(i).status !== "up");
            return (
              <div key={place} className="border-t border-separator-border py-1.5">
                <div className="mb-1.5 flex items-baseline justify-between gap-2">
                  <h3 className="m-0 truncate text-body-semibold">{place}</h3>
                  <span className={`shrink-0 text-body-2-regular ${w === "up" ? "hidden sm:inline" : ""}`} style={{ color: w === "up" ? "var(--color-text-secondary)" : STATUS[w].color }}>{w === "up" ? "All up" : `${bad[0].label} ${STATUS[w].label.toLowerCase()}`}</span>
                </div>
                <div className="flex flex-wrap gap-1">{list.map((i) => <Cell key={i.uid} item={i} onOpen={setOpen} />)}</div>
              </div>
            );
          })}
        </div>
      </Panel>
      )}

      {has("wan") && (
      <Panel title="Internet circuits" area="" note="Last 24 hours">
        <div className="flex flex-1 flex-col justify-between">
          {groupBy(of("wan")).map(({ place, list }) => {
            const ping = list.find((i) => i.type === "ping"), traffic = list.find((i) => i.type === "traffic");
            const w = worst(list.map((i) => read(i).status));
            const [site, isp] = splitCircuit(place);
            const M = STATUS[w];
            return (
              <button type="button" key={place} className="row gap-3 border-t border-separator-border py-1.5" style={{ borderRadius: 0 }} onClick={() => setOpen(list.find((i) => read(i).status === w) ?? list[0])}>
                <M.icon className="size-4 shrink-0" style={{ color: M.color }} aria-label={M.label} />
                <span className="min-w-0 flex-1"><span className="block truncate text-body-semibold">{site}</span><span className="block truncate text-body-2-regular text-text-secondary">{isp}</span></span>
                <span className="pointer-events-none hidden h-9 w-[24%] shrink-0 sm:block">
                  {traffic && <Spark item={traffic} />}
                </span>
                <span className="w-[88px] shrink-0 text-end tnum"><span className="block text-body-medium">{traffic ? read(traffic).value : ""}</span><span className="block text-body-2-regular" style={{ color: ping && read(ping).status !== "up" ? STATUS[read(ping).status].color : "var(--color-text-secondary)" }}>{ping ? `${read(ping).value} ping` : ""}</span></span>
                <RiArrowRightSLine className="size-4 shrink-0 text-text-tertiary" aria-hidden />
              </button>
            );
          })}
        </div>
      </Panel>
      )}

      </div>}
      <div className="blast">
      {(has("ap") || has("ups")) && <div className="bsub" style={{ ...cols([has("ap"), 5], [has("ups"), 3]), flexGrow: (has("ap") ? 5 : 0) + (has("ups") ? 3 : 0) }}>
      {has("ap") && <Panel title="Access points" area="" note={upNote(of("ap"))}><Matrix items={of("ap")} onOpen={setOpen} /></Panel>}
      {has("ups") && <Panel title="UPS" area="" note={upNote(of("ups"))}><Matrix items={of("ups")} onOpen={setOpen} /></Panel>}
      </div>}
      {(side || dns.length > 0) && <div className="bsub" style={{ ...cols([side, 2], [dns.length > 0, 2]), flexGrow: (side ? 2 : 0) + (dns.length ? 2 : 0) }}>
      {side && <div className="flex flex-col gap-2.5">
      {has("scada") && (
      <Panel title="SCADA" area={has("dc") ? "" : "flex-1"} note={upNote(of("scada"))}>
        <div className="flex flex-wrap gap-1.5">{of("scada").map((i) => <Cell key={i.uid} item={i} onOpen={setOpen} />)}</div>
        <ul className="m-0 mt-2 list-none p-0">
          {of("scada").filter((i) => read(i).status !== "up").map((i) => <li key={i.uid} className="text-body-2-regular"><b className="font-semibold">{i.label}</b> <span className="text-text-secondary">{STATUS[read(i).status].label.toLowerCase()}, {read(i).value}</span></li>)}
        </ul>
      </Panel>
      )}
      {has("dc") && (
      <Panel title="Domain controllers" area="flex-1">
        <div className="flex flex-col gap-1.5">
          {groupBy(of("dc")).map(({ place, list }) => (
            <div key={place} className="flex items-center justify-between gap-2"><span className="truncate text-body-medium">{place}</span><span className="flex shrink-0 gap-1">{list.map((i) => <Cell key={i.uid} item={i} onOpen={setOpen} />)}</span></div>
          ))}
        </div>
      </Panel>
      )}
      </div>}
      {dns.length > 0 && (
      <Panel title="DNS resolution" area="" note={`${dns.filter((i) => read(i).status === "up").length} of ${dns.length} resolving`}>
        <ul className="m-0 flex flex-1 list-none flex-col p-0">
          {dns.map((i) => {
            const r = read(i), M = STATUS[r.status];
            const word = r.status === "up" ? "Resolving" : r.status === "down" ? "Not resolving" : M.label;
            return (
              <li key={i.uid} className="border-t border-separator-border">
                <button type="button" className="row gap-2 py-1 text-start" onClick={() => setOpen(i)}>
                  <M.icon className="mt-0.5 size-4 shrink-0 self-start" style={{ color: M.color }} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-semibold break-words">{i.host || "DNS name not set"}</span>
                    <span className="block text-body-2-regular text-text-secondary"><span style={{ color: M.color }}>{word}</span> on {i.place}</span>
                  </span>
                  <span className="shrink-0 self-start text-body-2-regular tnum">{r.status === "down" ? "" : r.value}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Panel>
      )}
      </div>}
      </div>
      <DetailDrawer item={open} onClose={() => setOpen(null)} />
    </main>
  );
}

function Spark({ item }: { item: Item }) {
  const [s] = useHistory(item).list;
  if (!s) return null;
  return <EvilAreaChart data={s.data} config={TRAFFIC} animationType="none" className="h-9 w-full" chartProps={{ margin: { top: 2, bottom: 0, left: 0, right: 0 } }}><EvilAreaChart.Area dataKey="value" variant="gradient" strokeVariant="solid" strokeWidth={1.5} /></EvilAreaChart>;
}

function Matrix({ items, onOpen }: { items: Item[]; onOpen: (i: Item) => void }) {
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-2.5">
      {groupBy(items).sort((a, b) => b.list.length - a.list.length).map(({ place, list }) => (
        <div key={place} className="min-w-[60px]">
          <h3 className="m-0 mb-1 truncate text-body-2-regular text-text-secondary">{place}</h3>
          <div className="flex flex-wrap gap-1">{list.map((i) => <Cell key={i.uid} item={i} onOpen={onOpen} />)}</div>
        </div>
      ))}
    </div>
  );
}

function StatusTile({ title, n, small }: { title: string; n: Record<Status, number>; small: boolean }) {
  const active = Object.values(n).reduce((a, b) => a + b, 0) - n.pause;
  const pct = active ? Math.floor((n.up / active) * 1000) / 10 : 0;
  const r = small ? 98 : 118, thick = small ? 15 : 18;
  return (
    <Panel title={title} area="">
      <div className="relative mx-auto" style={{ width: r * 2 + 4, height: r + 4 }}>
        <EvilRadialChart data={[{ name: "up", value: pct }]} config={UPTIME} nameKey="name" variant="semi" max={100} innerRadius={r - thick - 8} outerRadius={r} chartProps={{ cy: r + 2, margin: { top: 0, bottom: 0, left: 0, right: 0 } }} className="absolute inset-0 size-full">
          <EvilRadialChart.RadialBar dataKey="value" barSize={thick} cornerRadius={9} />
        </EvilRadialChart>
        <p className="absolute inset-x-0 bottom-0 m-0 text-center"><span className={`block tnum ${small ? "text-title-1-semibold" : "text-display-4-semibold"}`}>{pct}%</span><span className="text-body-2-regular text-text-secondary">of active sensors up</span></p>
      </div>
      <dl className={`m-0 mt-auto grid grid-cols-3 gap-y-3 pt-3 ${small ? "gap-x-1" : "gap-x-3"}`}>
        {(["down", "warn", "unusual", "ack", "pause", "up"] as Status[]).map((s) => {
          const M = STATUS[s];
          return (
            <div key={s} className="flex flex-col-reverse">
              <dt className="flex items-center gap-1 text-body-2-regular text-text-secondary"><M.icon className="size-3.5 shrink-0" style={{ color: M.color }} aria-hidden /><span className="truncate">{s === "ack" ? "Ack’d" : M.label}</span></dt>
              <dd className="m-0 text-title-1-semibold tnum">{n[s].toLocaleString("en-US")}</dd>
            </div>
          );
        })}
      </dl>
    </Panel>
  );
}
