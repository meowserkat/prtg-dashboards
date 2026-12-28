import { useState } from "react";
import { RiAddLine, RiDeleteBinLine, RiPencilLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/base/modal/modal";
import { Switch } from "@/components/base/switch/switch";
import { STATUS } from "./status";
import { Head, Pick, SensorForm } from "./Admin";
import { HIGHLIGHTS, kindOf, sectionsOf, useStore, type Item, type OwnSection, type Section, type SectionInfo, type Status } from "./store";

const LAYOUTS: Record<"grid" | "list", string> = { grid: "Squares, grouped by location", list: "List with readings" };
const DEFAULT_TYPE: Partial<Record<Section, string>> = { wan: "traffic", ap: "ap", ups: "ups", dc: "ping", dns: "dns" };
const plural = (n: number) => `${n} sensor${n === 1 ? "" : "s"}`;

/** What is stored of the sections: only what differs from the built-in ones. */
const changed = (list: SectionInfo[]) => list.filter((s) => s.own || s.off || s.quiet.length || s.label !== s.builtIn).map((s): OwnSection => ({ key: s.key, label: s.label, ...(s.own ? { layout: s.layout } : {}), ...(s.off ? { off: true } : {}), ...(s.quiet.length ? { quiet: s.quiet } : {}) }));

/** One switch for each state that can highlight a tile. */
function HighlightSwitches({ quiet, onChange, className }: { quiet: Status[]; onChange: (quiet: Status[]) => void; className: string }) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-2 p-0 text-body-medium">Highlight the tile when a sensor is</legend>
      <div className={className}>{HIGHLIGHTS.map((h) => <Switch key={h} isSelected={!quiet.includes(h)} onChange={(on: boolean) => onChange(on ? quiet.filter((q) => q !== h) : [...quiet, h])}>{STATUS[h].label}</Switch>)}</div>
    </fieldset>
  );
}

/** The same switches on the page of a section that has its own, saved right away. */
export function SectionHighlights({ section }: { section: Section }) {
  const { settings, setSections } = useStore();
  const all = sectionsOf(settings);
  return <div className="mb-5"><HighlightSwitches className="flex flex-wrap gap-x-8 gap-y-2.5" quiet={all.find((s) => s.key === section)?.quiet ?? []} onChange={(quiet) => setSections(changed(all.map((s) => (s.key === section ? { ...s, quiet } : s))))} /></div>;
}

/** Which sections a dashboard has: the built-in ones, and any the admin makes. */
export function Sections() {
  const { items, settings, setSections } = useStore();
  const [edit, setEdit] = useState<SectionInfo | "new" | null>(null), [gone, setGone] = useState<SectionInfo | null>(null), [add, setAdd] = useState<Item | null>(null);
  const all = sectionsOf(settings), shown = all.filter((s) => !s.off);
  const sensors = (s: SectionInfo) => items.filter((i) => i.section === s.key || (s.key === "dns" && i.type === "dns")); /* the DNS section shows DNS sensors from every section */
  const store = (list: SectionInfo[], left?: Item[]) => setSections(changed(list), left);
  const remove = (s: SectionInfo) => { if (s.own) store(all.filter((x) => x.key !== s.key), items.filter((i) => i.section !== s.key)); else store(all.map((x) => (x.key === s.key ? { ...x, off: true } : x))); setGone(null); };
  return (
    <>
      <Head title="Sections" text="The tiles on this dashboard. Add a section of your own, then give it sensors. A section shows on the dashboard once it has one." action={<Button leadingIcon={RiAddLine} onClick={() => setEdit("new")}>Add section</Button>} />
      <ul className="m-0 list-none p-0">
        {shown.map((s) => { const n = sensors(s).length; return (
          <li key={s.key} className="flex flex-wrap items-center gap-3 border-t border-separator-border py-2.5">
            <span className="min-w-0 flex-1 basis-40"><span className="block truncate text-body-medium">{s.label}</span><span className="block truncate text-body-2-regular text-text-secondary tnum">{n ? plural(n) : "No sensors yet, so it isn’t shown"}{s.own ? `. ${LAYOUTS[s.layout]}` : ""}</span></span>
            {s.key !== "mw" && s.key !== "net" && <Button size="small" variant="secondary" aria-label={`Add sensor to ${s.label}`} onClick={() => setAdd({ uid: "", section: s.key, place: "", id: 0, label: "", type: DEFAULT_TYPE[s.key] ?? "switch" })}>Add sensor</Button>}
            <Button size="small" variant="secondary" iconOnly leadingIcon={RiPencilLine} aria-label={`Edit ${s.label}`} onClick={() => setEdit(s)} />
            <Button size="small" variant="secondary" iconOnly leadingIcon={RiDeleteBinLine} aria-label={`Remove ${s.label}`} onClick={() => (sensors(s).length ? setGone(s) : remove(s))} />
          </li>); })}
      </ul>
      {!shown.length && <p className="py-6 text-center text-body-regular text-text-secondary">No sections. Add the first one above.</p>}
      {add && <SensorForm item={add} onClose={() => setAdd(null)} />}
      {edit && <SectionForm section={edit === "new" ? null : edit} all={all} onClose={() => setEdit(null)}
        servers={edit === "new" ? [] : [...new Set(sensors(edit).map((i) => (kindOf(i.section) === "server" ? i.place : i.server ?? "")).filter(Boolean))].sort((a, b) => a.localeCompare(b, "en", { numeric: true }))}
        onSave={(s, names) => { store(all.some((x) => x.key === s.key) ? all.map((x) => (x.key === s.key ? s : x)) : [...all, s], Object.keys(names).length ? items.map((i) => (kindOf(i.section) === "server" && names[i.place] ? { ...i, place: names[i.place] } : i.server && names[i.server] ? { ...i, server: names[i.server] } : i)) : undefined); setEdit(null); }} />}
      {gone && (
        <Modal isOpen onOpenChange={(o: boolean) => !o && setGone(null)} size="sm" role="alertdialog">
          <ModalHeader title={`Remove ${gone.label}?`} description={gone.own ? `Its ${plural(sensors(gone).length)} leave${sensors(gone).length === 1 ? "s" : ""} this dashboard too. Nothing changes in PRTG.` : "The section, its counts and its alerts leave this dashboard. Its sensors are kept, and come back when you add the section again."} />
          <ModalFooter><Button variant="secondary" onClick={() => setGone(null)}>Cancel</Button><Button variant="danger" onClick={() => remove(gone)}>Remove</Button></ModalFooter>
        </Modal>
      )}
    </>
  );
}

function SectionForm({ section, all, servers, onSave, onClose }: { section: SectionInfo | null; all: SectionInfo[]; /** Names of the servers in it. */ servers: string[]; onSave: (s: SectionInfo, names: Record<string, string>) => void; onClose: () => void }) {
  const off = all.filter((s) => s.off);
  const [from, setFrom] = useState("new"), [name, setName] = useState(section?.label ?? ""), [layout, setLayout] = useState<"grid" | "list">(section?.layout ?? "grid");
  const [quiet, setQuiet] = useState(section?.quiet ?? []), [names, setNames] = useState<Record<string, string>>({});
  const back = section ? undefined : off.find((s) => s.key === from);
  const typed = name.trim(), label = typed.charAt(0).toUpperCase() + typed.slice(1);
  const taken = all.some((s) => s.key !== (section ?? back)?.key && s.label.toLowerCase() === label.toLowerCase());
  const own = section ? section.own : !back;
  const save = () => onSave(section ? { ...section, label, layout, quiet } : back ? { ...back, label, quiet, off: false } : { key: "x" + Math.random().toString(36).slice(2, 9), label, layout, quiet, own: true, off: false }, Object.fromEntries(Object.entries(names).map(([from, to]) => [from, to.trim()]).filter(([from, to]) => to && to !== from)));
  return (
    <Modal isOpen onOpenChange={(o: boolean) => !o && onClose()} isDismissable={false} size="sm">
      <form className="contents" onSubmit={(e) => { e.preventDefault(); if (label && !taken) save(); }}>
        <ModalHeader title={section ? "Edit section" : "Add section"} />
        <ModalBody>
          <div className="flex flex-col gap-4 pb-1">
            {!section && off.length > 0 && <Pick label="Section" value={from} onChange={(v) => { setFrom(v); setName(off.find((s) => s.key === v)?.label ?? ""); setQuiet(off.find((s) => s.key === v)?.quiet ?? []); }} options={[["new", "New section"], ...off.map((s) => [s.key, s.label] as [string, string])]} />}
            <Input id="sec-name" label="Name" isRequired maxLength={40} placeholder="Cameras" value={name} onChange={setName} hint={taken ? "Another section has that name. If it was removed, choose it above to bring it back." : undefined} />
            {own && <Pick label="Show sensors as" value={layout} onChange={(v) => setLayout(v as "grid" | "list")} options={Object.entries(LAYOUTS)} />}
            <HighlightSwitches className="grid grid-cols-2 gap-x-4 gap-y-2.5" quiet={quiet} onChange={setQuiet} />
            {servers.length > 0 && (
              <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
                <legend className="mb-2 p-0 text-body-medium">Server names</legend>
                {servers.map((n) => <Input key={n} aria-label={`Name of ${n}`} size="small" maxLength={120} value={names[n] ?? n} onChange={(v: string) => setNames({ ...names, [n]: v })} />)}
              </fieldset>
            )}
          </div>
        </ModalBody>
        <ModalFooter><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!label || taken}>{section ? "Save" : "Add section"}</Button></ModalFooter>
      </form>
    </Modal>
  );
}
