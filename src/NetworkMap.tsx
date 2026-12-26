import { useState } from "react";
import { RiAddLine, RiDeleteBinLine, RiPencilLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/base/modal/modal";
import { Switch } from "@/components/base/switch/switch";
import { toast } from "@/components/base/toast/toast";
import { Head, Pick } from "./Admin";
import { MapEditor } from "./MapEditor";
import { linksOf } from "./RadioMap";
import { SectionHighlights } from "./Sections";
import { StatusText } from "./status";
import { linkEnds, linkName, locationsIn, placesOf, placeText, useStore, type Item } from "./store";

type End = { site: string; from: string; name: string; id: string };
const uid = () => "n" + Math.random().toString(36).slice(2, 9);
const EMPTY: End = { site: "", from: "", name: "", id: "" };

/** The links of the Network Map: any two points, each with the sensor that watches it. */
export function NetworkMap() {
  const { items, setItems, read } = useStore();
  const [edit, setEdit] = useState<string | null>(null); /* a link's name, or "" for a new one */
  const net = items.filter((i) => i.section === "net"), links = linksOf(net, read);
  const remove = (place: string) => { const before = items; setItems(items.filter((i) => i.section !== "net" || i.place !== place)); toast(`Removed ${place}`, { actions: [{ label: "Undo", onClick: () => setItems(before) }] }); };
  return (
    <>
      <Head title="Network Map" text="Link any two points of your network, such as a core switch and an access switch. The map is its own section on the dashboard. It shows once there is a link." action={<Button leadingIcon={RiAddLine} onClick={() => setEdit("")}>Add link</Button>} />
      <SectionHighlights section="net" />
      <MapEditor net onOpen={(i) => setEdit(i.place)} />
      <ul className="m-0 list-none p-0">
        {links.map((l) => (
          <li key={l.place} className="flex flex-wrap items-center gap-3 border-t border-separator-border py-2.5">
            <span className="min-w-0 flex-1 basis-48"><span className="block truncate text-body-medium">{l.place}</span><span className="block truncate text-body-2-regular text-text-secondary tnum">{[[l.na, l.a], [l.nb, l.b]].map(([n, i]) => `${n as string}: ${i ? `ID ${(i as Item).id}` : "no sensor"}`).join(", ")}</span></span>
            <StatusText status={l.state} />
            <Button size="small" variant="secondary" iconOnly leadingIcon={RiPencilLine} aria-label={`Edit ${l.place}`} onClick={() => setEdit(l.place)} />
            <Button size="small" variant="secondary" iconOnly leadingIcon={RiDeleteBinLine} aria-label={`Remove ${l.place}`} onClick={() => remove(l.place)} />
          </li>
        ))}
      </ul>
      {!links.length && <p className="py-6 text-center text-body-regular text-text-secondary">No links yet. Add the first one above.</p>}
      {edit !== null && <NetLinkForm place={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

export function NetLinkForm({ place, onClose }: { place: string; onClose: () => void }) {
  const { items, setItems, admin } = useStore();
  const net = items.filter((i) => i.section === "net"), old = net.filter((i) => i.place === place), was = place ? linkEnds(place) : ["", ""];
  const start = (k: 0 | 1): End => { const i = old.find((x) => (x.end === "B") === (k === 1)); return place ? { site: old[0]?.sites?.[k] ?? "", from: "", name: was[k], id: i ? String(i.id) : "" } : EMPTY; };
  const [ends, setEnds] = useState<[End, End]>(() => [start(0), start(1)]);
  const [everywhere, setEverywhere] = useState(true);
  const set = (k: 0 | 1, p: Partial<End>) => setEnds(ends.map((e, n) => (n === k ? { ...e, ...p } : e)) as [End, End]);

  /* Points on the map come first, then every other sensor on this dashboard. */
  const points = new Map<string, string>();
  for (const i of net) { const [a, b] = linkEnds(i.place), n = i.end === "B" ? b : a; if (!points.get(n)) points.set(n, String(i.id)); for (const x of [a, b]) if (!points.has(x)) points.set(x, ""); }
  const home = (i: Item) => locationsIn(i)[0] ?? i.place;
  const sensors = items.filter((i) => i.section !== "net").sort((a, b) => home(a).localeCompare(home(b), "en", { numeric: true }) || Number(a.section === "mw") - Number(b.section === "mw"));
  const sites = placesOf(items, "location");
  /* Where a point is: the location chosen for it on any of its links, or else that of its sensor. */
  const siteOf = (n: string) => net.map((i) => i.sites?.[linkEnds(i.place).indexOf(n)]).find(Boolean) || sensors.filter((i) => String(i.id) === points.get(n)).flatMap(locationsIn)[0] || "";
  const nameOf = (i: Item) => (i.section === "mw" ? `${i.label} radio to ${linkEnds(i.place)[i.end === "B" ? 0 : 1]}` : `${placeText(i)} ${i.label}`.trim());
  const optionsAt = (site: string): [string, string][] => [
    ...[...points.keys()].filter((p) => !site || siteOf(p) === site).map((p) => [`p:${p}`, `${p} (on the map)`] as [string, string]),
    ...sensors.filter((i) => !site || locationsIn(i).includes(site)).map((i) => [`s:${i.uid}`, i.section === "mw" ? `${i.label}: radio, ${i.place}` : [placeText(i), i.label].filter(Boolean).join(": ")] as [string, string]),
    ["new", "Something else…"],
  ];
  /* A point picked from the list goes when it isn't at the new location. Typed names stay. */
  const move = (k: 0 | 1, site: string) => set(k, optionsAt(site).some(([v]) => v === ends[k].from) || !ends[k].from ? { site } : { ...EMPTY, site });
  const pick = (k: 0 | 1, v: string) => {
    if (v.startsWith("p:")) { const n = v.slice(2); set(k, { from: v, name: n, id: points.get(n) ?? "" }); return; }
    const i = sensors.find((x) => x.uid === v.slice(2));
    if (i) set(k, { from: v, name: nameOf(i).slice(0, 50), id: String(i.id) }); else set(k, { from: v, name: "", id: "" });
  };
  const clean = ends.map((e) => e.name.trim().replaceAll("↔", "-")), next = linkName(clean[0], clean[1]);
  const same = clean[0] !== "" && clean[0] === clean[1];
  const taken = links(net).some(([p, a, b]) => p !== place && ((a === clean[0] && b === clean[1]) || (a === clean[1] && b === clean[0])));
  const ok = clean[0] && clean[1] && !same && !taken && (Number(ends[0].id) > 0 || Number(ends[1].id) > 0);
  /* A point renamed here can keep its other links. */
  const renamed = place ? ([0, 1] as const).filter((k) => clean[k] && clean[k] !== was[k] && links(net).some(([p, a, b]) => p !== place && (a === was[k] || b === was[k]))) : [];
  const save = () => {
    const known = (id: number) => items.find((i) => i.section !== "net" && i.id === id)?.type ?? "generic";
    const fresh = ([0, 1] as const).filter((k) => Number(ends[k].id) > 0).map((k): Item => ({ uid: old.find((x) => (x.end === "B") === (k === 1))?.uid ?? uid(), section: "net", place: next, id: Number(ends[k].id), label: clean[k], type: known(Number(ends[k].id)), end: k ? "B" : "A", ...(ends[0].site || ends[1].site ? { sites: [ends[0].site, ends[1].site] as [string, string] } : {}) }));
    const to = (n: string) => { const k = renamed.find((x) => was[x] === n); return everywhere && k !== undefined ? clean[k] : n; };
    const rest = items.filter((i) => i.section !== "net" || i.place !== place).map((i) => { if (i.section !== "net") return i; const [a, b] = linkEnds(i.place).map(to); return { ...i, place: linkName(a, b), label: i.end === "B" ? b : a }; });
    const at = place ? items.findIndex((i) => i.section === "net" && i.place === place) : rest.length;
    setItems([...rest.slice(0, at), ...fresh, ...rest.slice(at)]); onClose();
  };
  return (
    <Modal isOpen onOpenChange={(o: boolean) => !o && onClose()} isDismissable={false} size="md">
      <form className="contents" onSubmit={(e) => { e.preventDefault(); if (ok) save(); }}>
        <ModalHeader title={place ? "Edit network link" : "Add network link"} description="The link is Up when the sensors at its ends are Up. One end can go without a sensor." />
        <ModalBody>
          <div className="grid gap-4 pb-1 sm:grid-cols-2">
            {([0, 1] as const).map((k) => {
              const e = ends[k], n = k ? "Second" : "First", known = admin!.found?.[e.id];
              return (
                <div key={k} className="flex min-w-0 flex-col gap-4">
                  <Pick label={`${n} location`} value={e.site || "all"} onChange={(v) => move(k, v === "all" ? "" : v)} options={[["all", "All locations"], ...sites.map((s) => [s, s] as [string, string])]} />
                  <Pick label={`${n} point`} value={e.from} onChange={(v) => pick(k, v)} options={optionsAt(e.site)} />
                  <Input id={`net-n${k}`} label="Name on the map" isRequired maxLength={50} value={e.name} onChange={(v: string) => set(k, { name: v })} />
                  <Input id={`net-i${k}`} label="Sensor ID" inputMode="numeric" value={e.id} onChange={(v: string) => set(k, { id: v.replace(/\D/g, "") })} hint={!e.id || !admin!.found ? undefined : known ? `In PRTG: ${known.name}, ${known.device}.` : "PRTG has no sensor with this ID."} />
                </div>
              );
            })}
          </div>
          {renamed.length > 0 && <div className="mt-3"><Switch isSelected={everywhere} onChange={setEverywhere}>Rename {renamed.map((k) => was[k]).join(" and ")} on its other links too</Switch></div>}
          {(same || taken) && <p role="status" className="m-0 mt-3 text-body-regular" style={{ color: "var(--st-warn)" }}>{same ? "A link needs two different points." : "These two points already have a link."}</p>}
        </ModalBody>
        <ModalFooter><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!ok}>{place ? "Save" : "Add link"}</Button></ModalFooter>
      </form>
    </Modal>
  );
}
const links = (net: Item[]) => [...new Set(net.map((i) => i.place))].map((p) => [p, ...linkEnds(p)] as const);
