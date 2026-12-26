import { useEffect, useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { toast } from "@/components/base/toast/toast";
import { FilePick, Head, Pick } from "./Admin";
import { nextPage, pageProblem, useStore, type Dash } from "./store";
import { fileName, fromFile, toFile, type Loaded } from "./transferFile";

const count = (n: number) => `${n} sensor${n === 1 ? "" : "s"}`;
const box = "m-0 list-none p-0 max-w-2xl";
const line = "border-t border-separator-border py-3 last:border-b";

export function Transfer() {
  return (
    <>
      <Head title="Export and Import" text="Save dashboards to a file, as a backup or to use on another computer. The file has their titles, sensors, locations, links, types, display and alert settings. It never has the PRTG address, API key, passwords or certificates." />
      <Export /><Import />
    </>
  );
}

function Export() {
  const { dashboards, admin } = useStore();
  const [off, setOff] = useState<string[]>([]);
  const picked = dashboards.filter((d) => !off.includes(d.id));
  const save = () => {
    const url = URL.createObjectURL(new Blob([toFile(picked, admin!.version)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = fileName(picked, picked.length === dashboards.length); a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <section aria-labelledby="export">
      <h2 id="export" className="m-0 mb-3 text-headline-semibold">Export</h2>
      <ul className={box}>
        {dashboards.map((d) => (
          <li key={d.id} className={line}><Checkbox isSelected={!off.includes(d.id)} onChange={(v) => setOff(v ? off.filter((x) => x !== d.id) : [...off, d.id])}>{d.title}<span className="text-body-regular text-text-secondary tnum">, /{d.page}.html, {count(d.items.length)}</span></Checkbox></li>
        ))}
      </ul>
      <Button className="mt-4" disabled={!picked.length} onClick={save}>{picked.length === 1 ? "Export 1 dashboard" : picked.length ? `Export ${picked.length} dashboards` : "Export"}</Button>
    </section>
  );
}

function Import() {
  const { dashboards, importDashboards } = useStore();
  const [file, setFile] = useState<File | null>(null), [round, setRound] = useState(0);
  const [found, setFound] = useState<Loaded[] | null>(null), [problem, setProblem] = useState(""), [busy, setBusy] = useState(false);
  const [to, setTo] = useState<string[]>([]); /* per dashboard in the file: "new", "skip" or the one it replaces */
  useEffect(() => {
    setFound(null); setProblem("");
    if (!file) return;
    if (file.size > 6 << 20) { setProblem("This file is too large to be a dashboard export."); return; }
    let old = false;
    void file.text().then((t) => { if (old) return; const l = fromFile(t).dashboards; setFound(l); setTo(l.map(() => "new")); }).catch((e: Error) => { if (!old) setProblem(e.message); });
    return () => { old = true; };
  }, [file]);

  /* New ones keep the page name from the file unless it is taken. */
  const pages = dashboards.map((d) => d.page);
  const plan = (found ?? []).map((d, n) => {
    const over = dashboards.find((x) => x.id === to[n]);
    let page = over?.page ?? d.page;
    if (!over && to[n] === "new") { if (pageProblem(page, pages)) page = nextPage(pages); pages.push(page); }
    return { d, over, page, how: to[n] };
  });
  const chosen = plan.filter((p) => p.how !== "skip"), over = plan.flatMap((p) => p.over ?? []);
  const twice = over.find((d, n) => over.indexOf(d) !== n);
  const run = async () => {
    setBusy(true); setProblem("");
    try {
      await importDashboards((l) => {
        const next = l.map((d): Dash => { const p = chosen.find((x) => x.over?.id === d.id); return p ? { ...p.d, id: d.id, page: d.page } : d; });
        return [...next, ...chosen.filter((p) => !p.over).map((p): Dash => ({ ...p.d, page: p.page, id: "d" + Math.random().toString(36).slice(2, 8) }))];
      });
      toast.success(chosen.length === 1 ? `${chosen[0].d.title} imported` : `${chosen.length} dashboards imported`);
      setFile(null); setRound(round + 1);
    } catch (e) { setProblem(`Nothing was imported. ${(e as Error).message}`); }
    setBusy(false);
  };
  return (
    <section aria-labelledby="import" className="mt-8 border-t border-separator-border pt-6">
      <h2 id="import" className="m-0 text-headline-semibold">Import</h2>
      <p className="m-0 mt-1 mb-4 max-w-[62ch] text-body-regular text-text-secondary">Choose an exported file. You see what is in it before anything changes, and an existing dashboard is only replaced if you pick it.</p>
      <div className="max-w-md"><FilePick key={round} id="import-file" label="Exported file" accept=".json" file={file} onPick={setFile} /></div>
      {found && <ul className={`${box} mt-5`}>
        {plan.map((p, n) => (
          <li key={n} className={`${line} grid items-center gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,1fr)_260px]`}>
            <span className="min-w-0"><span className="block truncate text-body-semibold">{p.d.title}</span><span className="block text-body-regular text-text-secondary tnum">{count(p.d.items.length)}{p.how === "skip" ? "" : `, opens at /${p.page}.html`}</span></span>
            <Pick label={`What to do with ${p.d.title}`} value={p.how} onChange={(v) => setTo(to.map((x, k) => (k === n ? v : x)))} options={[["new", "Add as a new dashboard"], ...dashboards.map((d): [string, string] => [d.id, `Replace ${d.title} (/${d.page}.html)`]), ["skip", "Don’t import"]]} />
          </li>
        ))}
      </ul>}
      {found && over.length > 0 && !twice && <p className="m-0 mt-4 max-w-[62ch] text-body-regular" style={{ color: "var(--st-warn)" }}>{over.map((d) => d.title).join(", ")} will lose {over.length === 1 ? "its" : "their"} current settings and sensors. Export {over.length === 1 ? "it" : "them"} first if you might want them back.</p>}
      {twice && <p role="alert" className="m-0 mt-4 text-body-regular" style={{ color: "var(--st-down)" }}>Two dashboards can’t both replace {twice.title}.</p>}
      {problem && <p role="alert" className="m-0 mt-4 max-w-[62ch] text-body-regular" style={{ color: "var(--st-down)" }}>{problem}</p>}
      {found && <Button className="mt-4" variant={over.length ? "danger" : "primary"} disabled={busy || !chosen.length || !!twice} onClick={run}>{busy ? "Importing…" : over.length ? `Import and replace ${over.length}` : "Import"}</Button>}
    </section>
  );
}
