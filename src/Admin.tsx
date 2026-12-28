import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { RiAddLine, RiAlertFill, RiArrowDownSLine, RiArrowUpDownLine, RiDashboardLine, RiDeleteBinLine, RiHistoryLine, RiLayoutGridLine, RiLogoutBoxRLine, RiPencilLine, RiServerLine, RiShieldKeyholeLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Checkbox } from "@/components/base/checkbox/checkbox";
import { Input } from "@/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/base/modal/modal";
import { SearchField } from "@/components/base/search-field/search-field";
import { Select, SelectItem } from "@/components/base/select/select";
import { Switch } from "@/components/base/switch/switch";
import { toast } from "@/components/base/toast/toast";
import { ApiError, api } from "./api";
import { StatusText } from "./status";
import { NetLinkForm, NetworkMap } from "./NetworkMap";
import { MapEditor } from "./MapEditor";
import { Layout } from "./Layout";
import { SectionHighlights, Sections } from "./Sections";
import { Transfer } from "./Transfer";
import changes from "./changelog.json";
import { AdminStore, circuitName, sectionsOf, kindOf, locationsIn, placeOptional, placesOf, placeText, removePlace, renamePlace, splitCircuit, type PlaceKind, groupBy, linkEnds, makeServer, nextPage, onDevice, pageProblem, radios, takesServer, typeFor, useStore, type Dash, type Item, type Section, type Settings } from "./store";

const APP_TABS = [["dashboards", "All Dashboards", RiLayoutGridLine], ["transfer", "Export and Import", RiArrowUpDownLine], ["connection", "PRTG Server", RiServerLine], ["https", "Web Access", RiShieldKeyholeLine], ["versions", "Versions", RiHistoryLine]] as const;
const DASH_TABS = [["title", "General"], ["tiles", "Display"], ["layout", "Tile Layout"], ["sections", "Sections"], ["sensors", "Sensors"], ["places", "Locations"], ["links", "Microwave Links"], ["circuits", "Internet Circuits"], ["map", "Network Map"], ["types", "Types"], ["alerts", "Alerts"]] as const;
type Tab = (typeof APP_TABS)[number][0] | (typeof DASH_TABS)[number][0];
export type At = { dash?: string; tab: Tab };

/** The part after /admin#: admin-https, or admin-<dashboard>-sensors */
function parseAdmin(hash: string, dashboards: Dash[]): At {
  const [, a, b] = hash.split("-");
  const d = dashboards.find((x) => x.id === a);
  if (d) return { dash: d.id, tab: DASH_TABS.find((t) => t[0] === b)?.[0] ?? "title" };
  return { tab: APP_TABS.find((t) => t[0] === a)?.[0] ?? "dashboards" };
}
const uid = () => "n" + Math.random().toString(36).slice(2, 9);

type Session = { signedIn: boolean; needsSetup: boolean; canSetup: boolean };

export function AdminPage({ theme }: { theme: ReactNode }) {
  const [hash, setHash] = useState(() => location.hash.slice(1));
  const [session, setSession] = useState<Session | null>(null), [problem, setProblem] = useState("");
  useEffect(() => { const h = () => { setHash(location.hash.slice(1)); window.scrollTo(0, 0); }; addEventListener("hashchange", h); return () => removeEventListener("hashchange", h); }, []);
  const look = () => api<Session>("/api/session").then((s) => { setSession(s); setProblem(""); }, (e: Error) => { setProblem(e.message); setTimeout(look, 5000); });
  useEffect(() => { document.title = "PRTG Dashboards Admin"; void look(); }, []);
  return (
    <>
      <header className="flex items-center gap-3 px-5 pt-3 pb-1"><div className="me-auto"><strong className="block text-title-3-semibold">PRTG Dashboards</strong><span className="block text-body-2-regular text-text-secondary tnum">Admin, version {changes[0].version}</span></div>{theme}</header>
      {problem && !session && <p role="alert" className="px-5 text-body-regular text-text-secondary">{problem} This page keeps trying.</p>}
      {session && (session.signedIn
        ? <AdminStore currentId={hash.split("-")[1] ?? ""} onSignedOut={look}><Admin hash={hash} go={(h) => { location.hash = h; }} /></AdminStore>
        : <SignIn session={session} onDone={look} />)}
    </>
  );
}

function SignIn({ session, onDone }: { session: Session; onDone: () => void }) {
  const fresh = session.needsSetup;
  const [pw, setPw] = useState(""), [again, setAgain] = useState(""), [problem, setProblem] = useState(""), [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (fresh && pw !== again) return setProblem("The two passwords aren’t the same.");
    setBusy(true);
    try { await api(fresh ? "/api/setup" : "/api/login", "POST", { password: pw }); onDone(); }
    catch (x) { setProblem((x as Error).message); setPw(""); setAgain(""); }
    setBusy(false);
  };
  return (
    <main className="mx-auto my-16 w-full max-w-sm px-4">
      <form className="panel flex flex-col gap-4" style={{ padding: 24, background: "var(--color-background-full)" }} onSubmit={submit}>
        <div><h1 className="m-0 text-title-1-semibold">{fresh ? "Create the admin password" : "Admin sign in"}</h1><p className="m-0 mt-1 text-body-regular text-text-secondary">{!fresh ? "The dashboards stay open to everyone on the network. Only changes need a password." : session.canSetup ? "You need it to change any settings. Keep it somewhere safe." : "This has to be done on the computer where the app is installed. Open this page there, using localhost in the address."}</p></div>
        {(!fresh || session.canSetup) && <>
          <Input id="pw" label="Password" type="password" autoComplete={fresh ? "new-password" : "current-password"} value={pw} onChange={(v: string) => { setPw(v); setProblem(""); }} hint={fresh ? "At least 10 characters." : undefined} />
          {fresh && <Input id="pw2" label="Password again" type="password" autoComplete="new-password" value={again} onChange={(v: string) => { setAgain(v); setProblem(""); }} />}
          {problem && <p role="alert" className="m-0 text-body-regular" style={{ color: "var(--st-down)" }}>{problem}</p>}
          <Button type="submit" disabled={busy || !pw}>{fresh ? "Create password" : "Sign in"}</Button>
        </>}
      </form>
    </main>
  );
}

function Admin({ hash, go }: { hash: string; go: (hash: string) => void }) {
  const { signOut, dashboards, dash } = useStore();
  const at = parseAdmin(hash, dashboards), { tab } = at;
  /* Which dashboards are unfolded in the navigation. Arriving at one unfolds it. */
  const [unfolded, setUnfolded] = useState<string[]>(at.dash ? [at.dash] : []);
  useEffect(() => { if (at.dash) setUnfolded((l) => (l.includes(at.dash!) ? l : [...l, at.dash!])); }, [at.dash]);
  const [menu, setMenu] = useState(false); // phones and tablets only
  const visit = (hash: string) => { setMenu(false); go(hash); };
  const top = ([k, label, Icon]: (typeof APP_TABS)[number]) => {
    const on = !at.dash && tab === k;
    return <button key={k} type="button" aria-current={on ? "page" : undefined} onClick={() => visit(k === "dashboards" ? "admin" : `admin-${k}`)} className="row nav-item gap-3 px-3 py-2 text-body-medium"><Icon className="size-5 shrink-0" aria-hidden /><span className="truncate">{label}</span></button>;
  };
  const [overview, transfer, ...system] = APP_TABS;
  const here = (at.dash ? DASH_TABS : APP_TABS).find((t) => t[0] === tab)?.[1];
  return (
    <main className={`mx-auto grid w-full ${tab === "layout" ? "" : "max-w-[1320px]"} items-start gap-3 p-3 lg:grid-cols-[272px_minmax(0,1fr)]`}>
      <div className="min-w-0">
        <button type="button" aria-expanded={menu} aria-controls="admin-nav" onClick={() => setMenu(!menu)} className="row panel justify-between lg:hidden" style={{ padding: "10px 16px", background: "var(--color-background-full)", border: "1px solid var(--color-separator-border)" }}>
          <span className="min-w-0"><span className="block text-body-2-regular text-text-secondary">{at.dash ? dash?.title : "Admin menu"}</span><span className="block truncate text-body-semibold">{here}</span></span><RiArrowDownSLine className={`size-5 shrink-0 ${menu ? "rotate-180" : ""}`} aria-hidden />
        </button>
        <nav id="admin-nav" aria-label="Admin" className={`panel flex-col gap-5 max-lg:mt-2 lg:flex ${menu ? "flex" : "hidden"}`} style={{ padding: 10, background: "var(--color-background-full)" }}>
          <section className="flex flex-col gap-0.5"><h2 className="m-0 px-3 pt-1.5 pb-1.5 text-body-2-medium text-text-secondary">Admin Settings</h2>{system.map(top)}</section>
          <section className="flex flex-col gap-0.5 border-t border-separator-border pt-4"><h2 className="m-0 px-3 pb-1.5 text-body-2-medium text-text-secondary">Dashboards</h2>
            {top(overview)}{top(transfer)}
            {dashboards.map((d) => {
              const open = unfolded.includes(d.id), mine = at.dash === d.id;
              return (
                <div key={d.id} className="nav-dash mt-1.5" data-open={open || undefined}>
                  <button type="button" aria-expanded={open} aria-label={d.title} data-within={(mine && !open) || undefined} onClick={() => setUnfolded(open ? unfolded.filter((x) => x !== d.id) : [...unfolded, d.id])} className="row nav-item gap-3 px-3 py-2">
                    <RiDashboardLine className="size-5 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1"><span className="block truncate text-body-semibold">{d.title}</span><span className="block truncate text-body-2-regular text-text-secondary">/{d.page}.html</span></span>
                    <RiArrowDownSLine className={`size-5 shrink-0 text-text-secondary transition-transform motion-reduce:transition-none ${open ? "" : "-rotate-90"}`} aria-hidden />
                  </button>
                  {open && <div className="nav-sub">{DASH_TABS.map(([k, l]) => <button key={k} type="button" aria-current={mine && tab === k ? "page" : undefined} onClick={() => visit(`admin-${d.id}-${k}`)} className="row nav-item px-3 py-1.5 text-body-regular">{l}</button>)}</div>}
                </div>
              );
            })}
          </section>
          <div className="border-t border-separator-border pt-2"><button type="button" onClick={signOut} className="row nav-item gap-3 px-3 py-2 text-body-medium text-text-secondary"><RiLogoutBoxRLine className="size-5 shrink-0" aria-hidden />Sign Out</button></div>
        </nav>
      </div>
      <div className="panel" style={{ padding: 24, background: "var(--color-background-full)" }}>
        {!at.dash ? (
          <>{tab === "dashboards" && <Dashboards go={go} />}{tab === "transfer" && <Transfer />}{tab === "connection" && <Connection />}{tab === "https" && <Https />}{tab === "versions" && <Versions />}</>
        ) : dash?.id === at.dash && (
          <div key={dash.id}>
            <p className="m-0 mb-1 text-body-regular text-text-secondary">{dash.title}, <a href={`/${dash.page}.html`} className="underline underline-offset-4">/{dash.page}.html</a></p>
            {tab === "title" && <Title />}{tab === "tiles" && <Tiles />}{tab === "layout" && <Layout />}{tab === "sections" && <Sections />}{tab === "sensors" && <Sensors />}{tab === "places" && <Places view="location" />}{tab === "links" && <Places view="link" />}{tab === "circuits" && <Places view="circuit" />}{tab === "map" && <NetworkMap />}{tab === "types" && <Types />}{tab === "alerts" && <Alerts />}
          </div>
        )}
      </div>
    </main>
  );
}

function Dashboards({ go }: { go: (hash: string) => void }) {
  const { dashboards, addDashboard, removeDashboard } = useStore();
  const [form, setForm] = useState<{ title: string; subtitle: string; page: string; from: string } | null>(null);
  const [gone, setGone] = useState<Dash | null>(null);
  const pages = dashboards.map((d) => d.page);
  const open = (from: string) => setForm({ title: "", subtitle: "", page: nextPage(pages), from });
  const problem = form ? pageProblem(form.page, pages) : "";
  return (
    <>
      <Head title="All Dashboards" text="Each dashboard has its own page, title, sensors and alerts. They all read from the same PRTG server." action={<Button leadingIcon={RiAddLine} onClick={() => open("")}>Add dashboard</Button>} />
      <ul className="m-0 list-none p-0">
        {dashboards.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-3 border-t border-separator-border py-3">
            <span className="min-w-0 flex-1 basis-56">
              <span className="block truncate text-headline-semibold">{d.title}</span>
              {d.subtitle && <span className="block truncate text-body-regular text-text-secondary">{d.subtitle}</span>}
              <span className="block text-body-regular"><a href={`/${d.page}.html`} className="underline underline-offset-4">/{d.page}.html</a><span className="text-text-secondary tnum">, {d.items.length} sensor{d.items.length === 1 ? "" : "s"}</span></span>
            </span>
            <Button size="small" variant="secondary" aria-label={`Settings for ${d.title}`} onClick={() => go(`admin-${d.id}-title`)}>Settings</Button>
            <Button size="small" variant="secondary" aria-label={`Copy ${d.title}`} onClick={() => open(d.id)}>Copy</Button>
            <Button size="small" variant="secondary" iconOnly leadingIcon={RiDeleteBinLine} aria-label={`Remove ${d.title}`} disabled={dashboards.length === 1} onClick={() => setGone(d)} />
          </li>
        ))}
      </ul>
      {form && (
        <Modal isOpen isDismissable={false} onOpenChange={(o: boolean) => !o && setForm(null)} size="md">
          <form className="contents" onSubmit={(e) => {
            e.preventDefault(); if (problem || !form.title.trim()) return;
            const id = addDashboard({ title: form.title.trim(), subtitle: form.subtitle.trim(), page: form.page }, dashboards.find((d) => d.id === form.from));
            setForm(null); go(`admin-${id}-${form.from ? "title" : "sensors"}`);
          }}>
            <ModalHeader title="Add dashboard" />
            <ModalBody><div className="grid gap-4 pb-1 sm:grid-cols-2">
              <Input id="n-title" label="Title" isRequired maxLength={60} value={form.title} onChange={(v: string) => setForm({ ...form, title: v })} />
              <Input id="n-sub" label="Subtitle" maxLength={80} value={form.subtitle} onChange={(v: string) => setForm({ ...form, subtitle: v })} />
              <PageName id="n-page" value={form.page} problem={problem} onChange={(page) => setForm({ ...form, page })} />
              <Pick label="Start from" value={form.from || "blank"} onChange={(v) => setForm({ ...form, from: v === "blank" ? "" : v })} options={[["blank", "Empty dashboard"], ...dashboards.map((d) => [d.id, `Copy of ${d.title}`] as [string, string])]} />
            </div></ModalBody>
            <ModalFooter><Button variant="secondary" onClick={() => setForm(null)}>Cancel</Button><Button type="submit" disabled={!!problem || !form.title.trim()}>Add dashboard</Button></ModalFooter>
          </form>
        </Modal>
      )}
      {gone && (
        <Modal isOpen onOpenChange={(o: boolean) => !o && setGone(null)} size="sm" role="alertdialog">
          <ModalHeader title={`Remove ${gone.title}?`} description={`Its settings are deleted and /${gone.page}.html stops working. Other dashboards and PRTG are not affected.`} />
          <ModalFooter><Button variant="secondary" onClick={() => setGone(null)}>Cancel</Button><Button variant="danger" onClick={() => { removeDashboard(gone.id); setGone(null); }}>Remove</Button></ModalFooter>
        </Modal>
      )}
    </>
  );
}

function PageName({ id, value, problem, onChange }: { id: string; value: string; problem: string; onChange: (v: string) => void }) {
  return <Input id={id} label="Page name" isRequired maxLength={40} value={value} isInvalid={!!problem} errorMessage={problem} hint={`Opens at /${value}.html`} onChange={(v: string) => onChange(v.toLowerCase().replace(/\s+/g, "-").replace(/\.html$/, ""))} />;
}

function Versions() {
  return (
    <>
      <Head title="Versions" text={`You are running version ${changes[0].version}.`} />
      <ol className="m-0 list-none p-0">
        {changes.map((c) => (
          <li key={c.version} className="grid gap-x-6 gap-y-1 border-t border-separator-border py-3 sm:grid-cols-[120px_minmax(0,1fr)]">
            <span><strong className="block text-headline-semibold tnum">{c.version}</strong><span className="text-body-2-regular text-text-secondary">{new Date(c.date + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</span></span>
            <ul className="m-0 flex list-disc flex-col gap-1 ps-4 text-body-regular">{c.changes.map((t) => <li key={t}>{t}</li>)}</ul>
          </li>
        ))}
      </ol>
    </>
  );
}

export function Head({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return <div className="mb-5 flex flex-wrap items-start justify-between gap-3"><div className="max-w-[62ch]"><h1 className="m-0 text-title-1-semibold">{title}</h1><p className="m-0 mt-1 text-body-regular text-text-secondary">{text}</p></div>{action}</div>;
}
export function Pick({ label, value, onChange, options, className }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; className?: string }) {
  return <Select label={label} placeholder="Choose…" selectedKey={value || null} onSelectionChange={(k) => onChange(String(k))} className={className} triggerClassName="w-full">{options.map(([k, l]) => <SelectItem key={k} id={k} textValue={l}>{l}</SelectItem>)}</Select>;
}

type Untrusted = { fingerprint: string; subject: string; expires: number };
type Tested = { sensors: number; ms: number; version: string };

function Connection() {
  const { admin, reload } = useStore();
  const { prtg, status } = admin!;
  const [d, setD] = useState({ host: prtg.host, port: String(prtg.port), https: prtg.https, inUrl: prtg.inUrl });
  const [old, setOld] = useState(prtg.inUrl); /* offered only once PRTG refuses a key */
  const [key, setKey] = useState(""), [trust, setTrust] = useState("");
  const [busy, setBusy] = useState<"" | "test" | "save">(""), [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [ask, setAsk] = useState<{ cert: Untrusted; then: "test" | "save" } | null>(null);
  const set = (p: Partial<typeof d>) => { setD({ ...d, ...p }); setTrust(""); setResult(null); };
  const moved = d.host !== prtg.host || +d.port !== prtg.port || d.https !== prtg.https;
  const ready = d.host.trim() && +d.port > 0 && +d.port < 65536 && (key || (prtg.hasKey && !moved));
  const run = async (what: "test" | "save", pin = trust) => {
    setBusy(what); setResult(null);
    const body = { host: d.host.trim(), port: +d.port, https: d.https, inUrl: d.inUrl, key, trust: pin };
    try {
      const t = await api<Tested>("/api/admin/prtg/test", "POST", body); /* saving tests first, so a slip never replaces settings that work */
      if (what === "save") { await api("/api/admin/prtg", "PUT", body); setKey(""); await reload(); toast.success("PRTG server saved"); }
      setResult({ ok: true, text: `Connected. PRTG ${t.version} sent ${t.sensors.toLocaleString("en-US")} sensors in ${t.ms} ms.` });
    } catch (e) {
      const cert = e instanceof ApiError ? (e.data.untrusted as Untrusted | undefined) : undefined;
      if (e instanceof ApiError && e.data.refused) setOld(true);
      if (cert) setAsk({ cert, then: what }); else setResult({ ok: false, text: (e as Error).message });
    }
    setBusy("");
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ready && !busy) void run("save"); }}>
      <Head title="PRTG Server" text="Where the app finds your PRTG server. Browsers never talk to PRTG or see the key." />
      {prtg.hasKey && <p className="mt-0 mb-5 text-body-regular"><span className="me-2 inline-block size-2 rounded-full" style={{ background: status.connected ? "var(--st-up)" : "var(--st-down)" }} aria-hidden />{status.connected ? `Connected, reading ${status.sensors.toLocaleString("en-US")} sensors.` : status.problem}</p>}
      <div className="grid max-w-2xl gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
        <Input id="host" label="Server name or IP address" isRequired value={d.host} onChange={(v: string) => set({ host: v })} />
        <Input id="port" label="Port" inputMode="numeric" value={d.port} onChange={(v: string) => set({ port: v.replace(/\D/g, "") })} />
        <div className="sm:col-span-2"><Switch isSelected={d.https} onChange={(v: boolean) => set({ https: v, port: v ? "443" : "80" })}>Use HTTPS</Switch>{!d.https && <p className="m-0 mt-2 text-body-regular" style={{ color: "var(--st-warn)" }}>Without HTTPS the API key crosses your network unencrypted.</p>}</div>
        <div className="sm:col-span-2"><Input id="apikey" label="API key" type="password" autoComplete="off" placeholder={prtg.hasKey && !moved ? "A key is saved. Type a new one to replace it." : ""} value={key} onChange={(v: string) => { setKey(v); setResult(null); }} hint={prtg.hasKey && moved ? "Enter the key again, because the server changed." : "Use a key with read access. It is stored encrypted and never shown again."} /></div>
        {old && <div className="sm:col-span-2"><Switch isSelected={d.inUrl} onChange={(v: boolean) => { setD({ ...d, inUrl: v }); setResult(null); }}>Send the key in the web address</Switch><p className="m-0 mt-2 text-body-regular text-text-secondary">Only for older PRTG versions that refuse a correct key. PRTG may write the key to its logs.</p></div>}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!ready || !!busy}>{busy === "save" ? "Checking…" : "Save"}</Button>
        <Button variant="secondary" disabled={!ready || !!busy} onClick={() => run("test")}>{busy === "test" ? "Testing…" : "Test connection"}</Button>
        <span role="status" className="min-w-0 text-body-medium" style={{ color: result?.ok ? "var(--st-up)" : "var(--st-down)" }}>{result?.text}</span>
      </div>
      {ask && (
        <Modal isOpen isDismissable={false} onOpenChange={(o: boolean) => !o && setAsk(null)} size="md">
          <ModalHeader title="Trust the PRTG server’s certificate?" description="This computer can’t confirm it. That is normal if PRTG uses the certificate it came with. The API key has not been sent yet." />
          <ModalBody><dl className="m-0 grid grid-cols-[90px_minmax(0,1fr)] gap-y-2 pb-1 text-body-regular">
            {[["Issued to", ask.cert.subject], ["Expires", date(ask.cert.expires)], ["SHA-256", ask.cert.fingerprint.match(/../g)!.join(" ")]].map(([k, v]) => <div key={k} className="contents"><dt className="text-text-secondary">{k}</dt><dd className="m-0 break-words">{v}</dd></div>)}
          </dl></ModalBody>
          <ModalFooter><Button variant="secondary" onClick={() => setAsk(null)}>Cancel</Button><Button onClick={() => { const { cert, then } = ask; setAsk(null); setTrust(cert.fingerprint); void run(then, cert.fingerprint); }}>Trust it</Button></ModalFooter>
        </Modal>
      )}
    </form>
  );
}
const date = (s: number) => new Date(s * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function Sensors() {
  const { items, setItems, types, read, settings } = useStore();
  const [q, setQ] = useState(""), [sec, setSec] = useState("all"), [edit, setEdit] = useState<Item | null>(null), [limit, setLimit] = useState(25), [dupes, setDupes] = useState(false), [device, setDevice] = useState(false);
  /* Same ID used twice in one section is usually a typing slip. */
  const twice = useMemo(() => { const c = new Map<string, number>(); items.filter((i) => i.section !== "net" /* one sensor can watch several links */).forEach((i) => c.set(i.section + i.id, (c.get(i.section + i.id) ?? 0) + 1)); return new Set(items.filter((i) => (c.get(i.section + i.id) ?? 0) > 1).map((i) => i.uid)); }, [items]);
  const list = items.filter((i) => (sec === "all" || i.section === sec) && (!dupes || twice.has(i.uid)) && `${i.label} ${placeText(i)} ${i.id}`.toLowerCase().includes(q.toLowerCase()));
  const blank: Item = { uid: "", section: sec === "all" || sec === "net" || sec === "mw" ? "device" : (sec as Section), place: "", id: 0, label: "", type: "switch" };
  const remove = (i: Item) => { const before = items; setItems(items.filter((x) => x.uid !== i.uid)); toast(`Removed ${i.label}`, { actions: [{ label: "Undo", onClick: () => setItems(before) }] }); };
  return (
    <>
      <Head title="Sensors" text="Every sensor on this dashboard. Find an ID in PRTG by opening the sensor and copying the number after id= in the address." action={<div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={() => setDevice(true)}>Add from device</Button><Button leadingIcon={RiAddLine} onClick={() => setEdit(blank)}>Add sensor</Button></div>} />
      {twice.size > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-background-secondary-default px-4 py-3 text-body-regular">
          <RiAlertFill className="size-5 shrink-0" style={{ color: "var(--st-warn)" }} aria-hidden /><span className="flex-1 basis-60">{twice.size} entries share a sensor ID with another entry in the same section. Check that each is meant to.</span>
          <Button size="small" variant="secondary" onClick={() => setDupes(!dupes)}>{dupes ? "Show all" : "Show them"}</Button>
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <SearchField aria-label="Search sensors" placeholder="Name, place or ID" value={q} onChange={(v: string) => { setQ(v); setLimit(25); }} className="w-full sm:w-72" />
        <Select aria-label="Section" selectedKey={sec} onSelectionChange={(k) => { setSec(String(k)); setLimit(25); }}>{[["all", "All sections"], ...sectionsOf(settings).map((s) => [s.key, s.off ? `${s.label} (removed)` : s.label])].map(([k, l]) => <SelectItem key={k} id={k} textValue={l}>{l}</SelectItem>)}</Select>
        <span className="ms-auto self-center text-body-regular text-text-secondary tnum">{list.length} sensors</span>
      </div>
      <ul className="m-0 list-none p-0">
        <li className="hidden grid-cols-[minmax(0,1.3fr)_minmax(0,1.5fr)_140px_80px_120px_80px] gap-3 py-2 text-body-2-medium text-text-secondary md:grid" aria-hidden><span>Name</span><span>Place</span><span>Type</span><span>ID</span><span>Status</span><span /></li>
        {list.slice(0, limit).map((i) => (
          <li key={i.uid} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-t border-separator-border py-2 text-body-regular md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.5fr)_140px_80px_120px_80px]">
            <span className="truncate text-body-medium">{i.label}</span>
            <span className="col-start-1 truncate text-text-secondary md:col-auto">{placeText(i) || "No location"}<span className="md:hidden"> · ID {i.id}</span></span>
            <span className="hidden truncate text-text-secondary md:block">{types.find((t) => t.key === i.type)?.label ?? i.type}</span>
            <span className="hidden items-center gap-1 tnum md:flex">{i.id}{twice.has(i.uid) && <RiAlertFill className="size-4" style={{ color: "var(--st-warn)" }} aria-label="ID used twice" />}</span>
            <span className="hidden md:block"><StatusText status={read(i).status} /></span>
            <span className="col-start-2 row-span-2 row-start-1 flex justify-end gap-1 md:col-auto md:row-auto">
              <Button size="small" variant="secondary" iconOnly leadingIcon={RiPencilLine} aria-label={`Edit ${i.label}`} onClick={() => setEdit(i)} />
              <Button size="small" variant="secondary" iconOnly leadingIcon={RiDeleteBinLine} aria-label={`Remove ${i.label}`} onClick={() => remove(i)} />
            </span>
          </li>
        ))}
      </ul>
      {!list.length && <p className="py-8 text-center text-body-regular text-text-secondary">{items.length ? "No sensors match. Clear the search or pick another section." : "No sensors yet. Add the first one above."}</p>}
      {list.length > limit && <Button className="mt-3" variant="secondary" onClick={() => setLimit(limit + 50)}>Show more</Button>}
      {edit?.section === "net" && <NetLinkForm place={edit.place} onClose={() => setEdit(null)} />}
      {edit && edit.section !== "net" && <SensorForm item={edit} onClose={() => setEdit(null)} />}
      {device && <DeviceForm section={blank.section} onClose={() => setDevice(false)} />}
    </>
  );
}

/** Adds several sensors of one PRTG device at once. */
function DeviceForm({ section, onClose }: { section: Section; onClose: () => void }) {
  const { items, setItems, types, dashboards, admin, settings } = useStore();
  /* A link takes one radio per end and a circuit needs its provider, so those keep their own forms. */
  const sections = sectionsOf(settings).filter((s) => !s.off && !["mw", "net", "wan"].includes(s.key));
  const [id, setId] = useState(""), [sec, setSec] = useState(sections.find((s) => s.key === section)?.key ?? sections[0]?.key ?? ""), [picked, setPicked] = useState(""), [fresh, setFresh] = useState(""), [typed, setTyped] = useState<string | null>(null), [ticked, setTicked] = useState<number[]>([]);
  const found = admin!.found, list = found ? onDevice(found, Number(id)) : [], name = list[0]?.device ?? "", sensor = found?.[id];
  const have = new Set(items.filter((i) => i.section === sec).map((i) => i.id)), open = list.filter((r) => !have.has(r.id)), chosen = open.filter((r) => ticked.includes(r.id));
  const located = takesServer(sec), all = dashboards.flatMap((x) => x.items);
  /* A device that is on a dashboard already keeps the name it has there. */
  const server = typed ?? (all.find((i) => i.server && list.some((r) => r.id === i.id))?.server || [...name].slice(0, 120).join("")), location = picked === "+" ? fresh.trim() : picked;
  const ok = chosen.length > 0 && !!sec && (located ? picked !== "+" || !!location : !!server.trim());
  const about = !found ? "No readings from PRTG yet." : !id ? "In PRTG, open the device and copy the number after id= in the address."
    : list.length ? `In PRTG: ${name}, ${list.length} ${list.length === 1 ? "sensor" : "sensors"}.`
    : sensor ? `That is a sensor.${sensor.parent ? ` Its device, ${sensor.device}, has the ID ${sensor.parent}.` : ""}`
    : Object.values(found).some((r) => r.parent) ? "PRTG has no sensors on a device with this ID." : "PRTG didn’t say which device its sensors are on.";
  const save = (e: FormEvent) => {
    e.preventDefault(); if (!ok) return;
    setItems([...items, ...chosen.map((r): Item => ({ uid: uid(), section: sec, ...(located ? { place: location, server: server.trim() || undefined } : { place: server.trim() }), id: r.id, label: [...r.name].slice(0, 120).join("").trim() || `Sensor ${r.id}`, type: sec === "dns" ? "dns" : typeFor(r, types) }))]);
    toast.success(chosen.length === 1 ? "1 sensor added" : `${chosen.length} sensors added`); onClose();
  };
  return (
    <Modal isOpen isDismissable={false} onOpenChange={(o: boolean) => !o && onClose()} size="md">
      <form onSubmit={save} className="contents">
        <ModalHeader title="Add from device" />
        <ModalBody>
          <div className="grid gap-4 pb-1 sm:grid-cols-2">
            <Input id="dev-id" label="Device ID" isRequired inputMode="numeric" className="sm:col-span-2" value={id} onChange={(v: string) => { setId(v.replace(/\D/g, "")); setTicked([]); setTyped(null); }} hint={about} />
            {list.length > 0 && <>
              <Pick label="Section" value={sec} onChange={setSec} options={sections.map((s) => [s.key, s.label])} />
              <Input id="dev-server" label="Server name" isRequired={!located} value={server} onChange={setTyped} />
              {located && <Pick label="Location" value={picked || "-"} onChange={(v) => setPicked(v === "-" ? "" : v)} options={[["-", "No location"], ...placesOf(all, "location").map((p) => [p, p] as [string, string]), ["+", "New location…"]]} />}
              {located && picked === "+" && <Input id="dev-place" label="New location" isRequired value={fresh} onChange={setFresh} />}
              <div role="group" aria-label="Sensors on this device" className="sm:col-span-2">
                <Checkbox isDisabled={!open.length} isSelected={open.length > 0 && chosen.length === open.length} isIndeterminate={chosen.length > 0 && chosen.length < open.length} onChange={(v) => setTicked(v ? open.map((r) => r.id) : [])}>All sensors</Checkbox>
                <ul className="m-0 mt-2 list-none p-0">
                  {list.map((r) => <li key={r.id} className="border-t border-separator-border py-2"><Checkbox isDisabled={have.has(r.id)} isSelected={have.has(r.id) || ticked.includes(r.id)} onChange={(v) => setTicked(v ? [...ticked, r.id] : ticked.filter((x) => x !== r.id))}>{r.name}<span className="text-body-regular text-text-secondary tnum">, {have.has(r.id) ? "already in this section" : `ID ${r.id}`}</span></Checkbox></li>)}
                </ul>
              </div>
            </>}
          </div>
        </ModalBody>
        <ModalFooter><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!ok}>{chosen.length > 1 ? `Add ${chosen.length} sensors` : "Add sensor"}</Button></ModalFooter>
      </form>
    </Modal>
  );
}

export function SensorForm({ item, onClose }: { item: Item; onClose: () => void }) {
  const { items, setItems, types, dashboards, admin, settings } = useStore();
  const [d, setD] = useState(item), [id, setId] = useState(item.id ? String(item.id) : ""), [fresh, setFresh] = useState("");
  const found = admin!.found, known = found?.[id];
  const about = !id || !found ? "" : known ? `In PRTG: ${known.name}, ${known.device}.` : "PRTG has no sensor with this ID.";
  /* One choice per kind of place, so switching section or type and back never loses it. */
  const [at, setAt] = useState<Record<PlaceKind, string>>(() => ({ location: "", server: "", link: "", [kindOf(item.section)]: item.section === "wan" ? splitCircuit(item.place)[0] : item.place }) as Record<PlaceKind, string>);
  const [provider, setProvider] = useState(item.section === "wan" ? splitCircuit(item.place)[1] : "");
  const kind = kindOf(d.section), picked = at[kind], wan = d.section === "wan";
  /* Every dashboard's places are offered, so a new dashboard doesn't start from nothing. Links stay with their own. */
  /* Which end of each microwave link has no radio. Only those links can take one, so a link never has a third. */
  const free = new Map(groupBy(items.filter((i) => i.section === "mw" && i.uid !== item.uid)).flatMap(({ place, list }) => { const { a, b } = radios(list); return a && b ? [] : [[place, a ? "B" : "A"] as const]; }));
  const own = item.section === "mw" ? item.place : "";
  const places = kind === "link" ? [...new Set([own, ...free.keys()].filter(Boolean))] : placesOf(dashboards.flatMap((x) => x.items), kind);
  const base = picked === "+" ? fresh.trim() : picked, place = wan ? (picked === "+" && !base ? "" : circuitName(base, provider.trim())) : base;
  const blank = placeOptional(d.section) && !picked; /* a location is optional, a server or link is not */
  const label = { location: "Location", server: "Server", link: "Link" }[kind];
  const clash = items.find((i) => i.uid !== d.uid && i.section === d.section && i.id === Number(id));
  const ok = d.label.trim() && Number(id) > 0 && (place || blank) && (!wan || provider.trim());
  const save = (e: FormEvent) => {
    e.preventDefault(); if (!ok) return;
    const next = { ...d, uid: d.uid || uid(), id: Number(id), label: d.label.trim(), place, server: (takesServer(d.section) && d.server?.trim()) || undefined, end: d.section !== "mw" ? undefined : place === own ? item.end : free.get(place) };
    setItems(d.uid ? items.map((i) => (i.uid === d.uid ? next : i)) : [...items, next]); onClose();
  };
  /* No backdrop dismissal: picking from a menu that overhangs the dialog could close it and lose the entry. */
  return (
    <Modal isOpen isDismissable={false} onOpenChange={(o: boolean) => !o && onClose()} size="md">
      <form onSubmit={save} className="contents">
        <ModalHeader title={d.uid ? "Edit sensor" : "Add sensor"} />
        <ModalBody>
          <div className="grid gap-4 pb-1 sm:grid-cols-2">
            <Input id="s-id" label="Sensor ID" isRequired inputMode="numeric" value={id} onChange={(v: string) => setId(v.replace(/\D/g, ""))} hint={[about, clash && `Also used by ${clash.label}${placeText(clash) && ` (${placeText(clash)})`}.`].filter(Boolean).join(" ") || undefined} />
            <Input id="s-name" label="Name" isRequired value={d.label} onChange={(v: string) => setD({ ...d, label: v })} />
            <Pick label="Section" value={d.section} onChange={(v) => setD({ ...d, section: v as Section, type: v === "dns" ? "dns" : d.type })} options={sectionsOf(settings).filter((s) => s.key !== "net" && (s.key !== "mw" || own || free.size > 0) && (!s.off || s.key === item.section)).map((s) => [s.key, s.label])} />
            <Pick label="Sensor type" value={d.type} onChange={(v) => setD({ ...d, type: v })} options={types.map((t) => [t.key, t.label])} />
            {d.type === "dns" && <Input id="s-host" label="DNS name it looks up" placeholder="www.example.com" value={d.host ?? ""} onChange={(v: string) => setD({ ...d, host: v.trim() })} hint="Shown in the DNS Resolution section." />}
            <Pick label={label} value={blank ? "-" : picked} onChange={(v) => { setAt({ ...at, [kind]: v === "-" ? "" : v }); const site = kind === "link" && v !== own && linkEnds(v)[free.get(v) === "B" ? 1 : 0]; if (site) setD({ ...d, label: site }); }} options={[...(kind === "location" ? [["-", "No location"] as [string, string]] : []), ...places.map((p) => [p, p] as [string, string]), ...(kind === "link" ? [] : [["+", `New ${label.toLowerCase()}…`] as [string, string]])]} />
            {picked === "+" && <Input id="s-place" label={`New ${label.toLowerCase()}`} value={fresh} onChange={setFresh} />}
            {takesServer(d.section) && <Input id="s-server" label="Server name" value={d.server ?? ""} onChange={(v: string) => setD({ ...d, server: v })} hint="Optional, for a sensor on a server." />}
            {wan && <Input id="s-isp" label="Provider" isRequired placeholder="Provider A Fiber" value={provider} onChange={setProvider} />}
            {kind === "link" && <p className="m-0 text-body-2-regular text-text-secondary sm:col-span-2">Only links with a radio missing are listed, and the name is the site at that end. To make a new link, open Microwave Links in this dashboard’s menu, then choose Add link.</p>}
          </div>
        </ModalBody>
        <ModalFooter><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!ok}>{d.uid ? "Save" : "Add sensor"}</Button></ModalFooter>
      </form>
    </Modal>
  );
}

const NEW: Item = { uid: "", section: "device", place: "", id: 0, label: "", type: "switch" };
type View = Exclude<PlaceKind, "server"> | "circuit";
const VIEWS: Record<View, { title: string; text: string }> = {
  location: { title: "Locations", text: "The places on this dashboard. Every section shares them: rename a location once and it changes everywhere. Give two locations the same name to join them. If one is really a server, choose Make it a server." },
  link: { title: "Microwave Links", text: "The radio links between two sites. A link is Up only when the radios at both ends are Up." },
  circuit: { title: "Internet Circuits", text: "The internet connections on this dashboard. Each is a location and a provider, with its traffic and ping sensors." },
};

function Places({ view }: { view: View }) {
  const [add, setAdd] = useState<Item | null>(null);
  const { items, setItems, settings } = useStore();
  const [edit, setEdit] = useState<string | null>(null), [name, setName] = useState("");
  const [link, setLink] = useState<{ a: string; ai: string; b: string; bi: string } | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [newSite, setNewSite] = useState<{ a?: boolean; b?: boolean }>({});
  const sites = placesOf(items, "location");
  const linked = !!link?.a && !!link.b && groupBy(items.filter((i) => i.section === "mw")).some((g) => [link.a.trim(), link.b.trim()].every((s) => g.list.some((i) => i.label === s)));
  const inView = (i: Item, place: string) => (view === "location" ? locationsIn(i).includes(place) : view === "circuit" ? i.section === "wan" && i.place === place : i.section !== "net" && kindOf(i.section) === view && i.place === place);
  const names = view === "circuit" ? groupBy(items.filter((i) => i.section === "wan")).map((g) => g.place) : placesOf(items.filter((i) => i.section !== "net"), view);
  const groups = names.map((place) => ({ place, list: items.filter((i) => inView(i, place)) }));
  const usedIn = (list: Item[]) => sectionsOf(settings).map((s) => [s.label, list.filter((i) => i.section === s.key).length] as const).filter(([, n]) => n).map(([l, n]) => `${l} ${n}`).join(", ");
  const to = name.trim(), joins = !!edit && to !== edit && names.includes(to);
  /* A link needs two different ends. */
  const loop = !!edit && view === "location" && joins && groupBy(items.filter((i) => i.section === "mw")).some((g) => g.list.some((i) => i.label === edit) && g.list.some((i) => i.label === to));
  const rename = () => {
    if (!to || loop) return;
    if (to !== edit) { setItems(view === "location" ? renamePlace(items, edit!, to) : items.map((i) => (inView(i, edit!) ? { ...i, place: to } : i))); }
    setEdit(null);
  };
  return (
    <>
      <Head title={VIEWS[view].title} text={VIEWS[view].text}
        action={view === "link" ? <Button leadingIcon={RiAddLine} onClick={() => { setNewSite({}); setLink({ a: "", ai: "", b: "", bi: "" }); }}>Add link</Button> : view === "circuit" ? <Button leadingIcon={RiAddLine} onClick={() => setAdd({ ...NEW, section: "wan", type: "traffic" })}>Add circuit sensor</Button> : undefined} />
      {view !== "location" && <SectionHighlights section={view === "link" ? "mw" : "wan"} />}
      {view === "link" && <MapEditor onOpen={() => {}} />}
      {add && <SensorForm item={add} onClose={() => setAdd(null)} />}
      <ul className="m-0 list-none p-0">
        {groups.map(({ place, list }) => (
          <li key={place} className="flex flex-wrap items-center gap-3 border-t border-separator-border py-2.5">
            {edit === place ? (
              <form className="flex flex-1 flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); rename(); }}><Input id="rename" aria-label="Name" value={name} onChange={setName} autoFocus className="flex-1 basis-48" /><Button size="small" type="submit" disabled={!to || loop}>{joins ? "Join" : "Save"}</Button><Button size="small" variant="secondary" onClick={() => setEdit(null)}>Cancel</Button>{joins && <span role="status" className="basis-full text-body-2-regular text-text-secondary">{loop ? `${edit} and ${to} are linked to each other, so they can’t be one location.` : `${to} exists already. Saving joins the two.`}</span>}</form>
            ) : (
              <>
                <span className="min-w-0 flex-1 basis-40"><span className="block truncate text-body-medium">{place.replace(/^– /, "")}</span><span className="block truncate text-body-2-regular text-text-secondary">{view === "link" ? list.map((i) => `${i.label} ${i.id}`).join(", ") : usedIn(list)}</span></span>
                {view === "location" && makeServer(items, place) && <Button size="small" variant="secondary" aria-label={`Make ${place} a server`} onClick={() => { const before = items; setItems(makeServer(items, place)!); toast(`${place} is a server now`, { actions: [{ label: "Undo", onClick: () => setItems(before) }] }); }}>Make it a server</Button>}
                <Button size="small" variant="secondary" onClick={() => { setEdit(place); setName(place); }}>Rename</Button>
                <Button size="small" variant="secondary" iconOnly leadingIcon={RiDeleteBinLine} aria-label={`Remove ${place}`} onClick={() => setGone(place)} />
              </>
            )}
          </li>
        ))}
      </ul>
      {!groups.length && <p className="py-6 text-center text-body-regular text-text-secondary">Nothing here yet.</p>}
      {view === "location" && <p className="mt-3 text-body-regular text-text-secondary">To add a location, add a sensor under Sensors and choose “New location…”.</p>}
      {gone && (
        <Modal isOpen onOpenChange={(o: boolean) => !o && setGone(null)} size="sm" role="alertdialog">
          <ModalHeader title={`Remove ${gone}?`} description={view === "location" ? "Its sensors, circuits and microwave links leave this dashboard. Nothing changes in PRTG." : "Its sensors leave this dashboard. Nothing changes in PRTG."} />
          <ModalFooter><Button variant="secondary" onClick={() => setGone(null)}>Cancel</Button><Button variant="danger" onClick={() => { setItems(view === "location" ? removePlace(items, gone) : items.filter((i) => !inView(i, gone))); setGone(null); }}>Remove</Button></ModalFooter>
        </Modal>
      )}
      {link && (
        <Modal isOpen onOpenChange={(o: boolean) => !o && setLink(null)} isDismissable={false} size="md">
          <form className="contents" onSubmit={(e) => {
            e.preventDefault(); const place = `${link.a.trim()} ↔ ${link.b.trim()}`;
            setItems([...items, { uid: uid(), section: "mw", place, id: Number(link.ai), label: link.a.trim(), type: "radio", end: "A" }, { uid: uid(), section: "mw", place, id: Number(link.bi), label: link.b.trim(), type: "radio", end: "B" }]); setLink(null);
          }}>
            <ModalHeader title="Add microwave link" description="The map redraws itself to fit the new link." />
            <ModalBody><div className="grid gap-4 pb-1 sm:grid-cols-2">
              {(["a", "b"] as const).map((end) => {
                const n = end === "a" ? "First" : "Second", other = link[end === "a" ? "b" : "a"], fresh = !!newSite[end];
                return (
                  <div key={end} className="flex flex-col gap-4">
                    <Pick label={`${n} site`} value={fresh ? "+" : link[end]} onChange={(v) => { setNewSite({ ...newSite, [end]: v === "+" }); setLink({ ...link, [end]: v === "+" ? "" : v }); }}
                      options={[...sites.filter((s) => s !== other).map((s) => [s, s] as [string, string]), ["+", "New site…"]]} />
                    {fresh && <Input id={`l-${end}`} label="New site name" value={link[end]} onChange={(v: string) => setLink({ ...link, [end]: v })} />}
                    <Input id={`l-${end}i`} label="Radio sensor ID" inputMode="numeric" value={link[`${end}i`]} onChange={(v: string) => setLink({ ...link, [`${end}i`]: v.replace(/\D/g, "") })} />
                  </div>
                );
              })}
            </div>
            {linked && <p className="m-0 mt-3 text-body-regular" style={{ color: "var(--st-warn)" }}>These two sites already have a link.</p>}</ModalBody>
            <ModalFooter><Button variant="secondary" onClick={() => setLink(null)}>Cancel</Button><Button type="submit" disabled={!(link.a.trim() && link.b.trim() && link.a.trim() !== link.b.trim() && +link.ai && +link.bi) || linked}>Add link</Button></ModalFooter>
          </form>
        </Modal>
      )}
    </>
  );
}

function Types() {
  const { types, setTypes, items } = useStore();
  const [name, setName] = useState("");
  const key = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const taken = types.some((t) => t.key === key);
  return (
    <>
      <Head title="Types" text="The kinds of device or check you can give a sensor. A type in use can be renamed but not removed." />
      <form className="mb-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (key && !taken) { setTypes([...types, { key, label: name.trim() }]); setName(""); } }}>
        <Input id="t-new" label="New type" placeholder="Badge reader" value={name} onChange={setName} className="w-full sm:w-64" /><Button type="submit" disabled={!key || taken}>Add type</Button>
      </form>
      <ul className="m-0 grid list-none gap-x-8 p-0 md:grid-cols-2">
        {types.map((t) => { const used = items.filter((i) => i.type === t.key).length; return (
          <li key={t.key} className="flex items-center gap-3 border-t border-separator-border py-2">
            <Input id={`t-${t.key}`} aria-label={`Name of ${t.label}`} size="small" value={t.label} onChange={(v: string) => setTypes(types.map((x) => (x.key === t.key ? { ...x, label: v } : x)))} className="flex-1" />
            <span className="w-24 text-body-2-regular text-text-secondary tnum">{used ? `${used} sensors` : "Not used"}</span>
            <Button size="small" variant="secondary" iconOnly leadingIcon={RiDeleteBinLine} aria-label={`Remove ${t.label}`} disabled={used > 0} onClick={() => setTypes(types.filter((x) => x.key !== t.key))} />
          </li>); })}
      </ul>
    </>
  );
}

export function FilePick({ id, label, accept, file, onPick }: { id: string; label: string; accept: string; file: File | null; onPick: (f: File | null) => void }) {
  return (
    <div>
      <span className="mb-1 block text-body-medium">{label}</span>
      <div className="flex min-w-0 items-center gap-3">
        <label htmlFor={id} className="inline-flex h-9 shrink-0 cursor-pointer items-center rounded-2lg border border-border-button-default bg-background-primary-default px-3 text-body-medium hover:bg-background-primary-hover has-focus-visible:ring-2 has-focus-visible:ring-border-focus-ring">
          Choose file<input id={id} type="file" accept={accept} className="sr-only" onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
        </label>
        <span className="min-w-0 truncate text-body-regular text-text-secondary">{file?.name ?? accept.split(",").join(" or ")}</span>
      </div>
    </div>
  );
}
async function base64(f: File | null) {
  if (!f) return "";
  if (f.size > 1_000_000) throw new Error("That file is too large to be a certificate.");
  return btoa(Array.from(new Uint8Array(await f.arrayBuffer()), (b) => String.fromCharCode(b)).join(""));
}

function Https() {
  const { admin, reload } = useStore();
  const { cert } = admin!;
  const [kind, setKind] = useState("pfx"), [file, setFile] = useState<File | null>(null), [keyFile, setKeyFile] = useState<File | null>(null), [pw, setPw] = useState("");
  const [port, setPort] = useState(String(admin!.port)), [problem, setProblem] = useState({ cert: "", port: "" }), [round, setRound] = useState(0);
  const ready = file && (kind === "pfx" || keyFile);
  const portOk = +port > 0 && +port < 65536;
  const address = (p: number) => `https://${location.hostname}${p === 443 ? "" : `:${p}`}`;
  const facts: [string, string][] = [["In use", cert.own ? "Your certificate" : "Self-signed, made by this app"], ...(cert.own ? [["File", cert.file ?? ""], ["Issued by", cert.issuer]] as [string, string][] : []), ["Issued to", cert.names.join(", ")], ["Expires", date(cert.expires)], ...(cert.renews ? [["Renews", `Automatically on ${date(cert.renews)}, a week before it expires`]] as [string, string][] : [])];
  const clear = () => { setFile(null); setKeyFile(null); setPw(""); setRound(round + 1); setProblem({ ...problem, cert: "" }); };
  const upload = async () => {
    try { await api("/api/admin/cert", "POST", { kind, file: file!.name, cert: await base64(file), key: await base64(keyFile), password: pw }); clear(); await reload(); toast.success("Certificate installed"); }
    catch (e) { setProblem({ ...problem, cert: (e as Error).message }); }
  };
  const move = async () => {
    try { await api("/api/admin/port", "PUT", { port: +port }); toast.success("Port changed. Opening the new address."); setTimeout(() => { location.href = `${address(+port)}/admin#admin-https`; }, 1200); }
    catch (e) { setProblem({ ...problem, port: (e as Error).message }); }
  };
  return (
    <div className="max-w-2xl">
      <Head title="Web Access" text="The dashboard and admin pages are served over HTTPS only, on the port chosen during installation." />
      {cert.warning && <p className="mt-0 mb-4 flex items-center gap-3 rounded-xl bg-background-secondary-default px-4 py-3 text-body-regular"><RiAlertFill className="size-5 shrink-0" style={{ color: "var(--st-warn)" }} aria-hidden />{cert.warning}</p>}
      <dl className="m-0 mb-4 grid grid-cols-[110px_minmax(0,1fr)] gap-y-2 text-body-regular">
        {[["Address", address(admin!.port)] as [string, string], ...facts].map(([k, v]) => <div key={k} className="contents"><dt className="text-text-secondary">{k}</dt><dd className="m-0 break-words">{v}</dd></div>)}
      </dl>
      {!cert.own && (
        <div className="mb-6">
          <p className="m-0 mb-3 text-body-regular text-text-secondary">Browsers show a warning until the computer trusts this app. Install the app’s root certificate once on each computer, by hand or with Group Policy. It stays the same when the 47-day certificate renews, so the warning doesn’t come back.</p>
          <Button variant="secondary" onClick={() => { location.href = "/api/root.crt"; }}>Download root certificate</Button>
        </div>
      )}
      {cert.own && <Button variant="secondary" className="mb-6" onClick={async () => { try { await api("/api/admin/cert", "DELETE"); await reload(); toast.success("Back to the self-signed certificate"); } catch (e) { toast.error((e as Error).message); } }}>Go back to self-signed</Button>}

      <form className="border-t border-separator-border pt-5" onSubmit={(e) => { e.preventDefault(); if (ready) void upload(); }}>
        <h2 className="m-0 mb-1 text-headline-semibold">{cert.own ? "Replace the certificate" : "Upload a certificate"}</h2>
        <p className="m-0 mb-4 text-body-regular text-text-secondary">The app checks the file, password and expiry date first. If anything is wrong, the current certificate stays in use.</p>
        <div className="mb-4 grid items-start gap-4 sm:grid-cols-2">
          <Pick label="Format" value={kind} onChange={(v) => { setKind(v); clear(); }} options={[["pfx", "PFX (one file)"], ["pem", "PEM (certificate and key)"]]} className="sm:col-span-2 sm:w-72" />
          <FilePick key={`c${kind}${round}`} id="cert-file" label={kind === "pfx" ? "Certificate file" : "Certificate, with its chain"} accept={kind === "pfx" ? ".pfx,.p12" : ".pem,.crt"} file={file} onPick={setFile} />
          {kind === "pem" && <FilePick key={`k${round}`} id="cert-key" label="Private key" accept=".key,.pem" file={keyFile} onPick={setKeyFile} />}
          <Input id="cert-pw" label={kind === "pfx" ? "File password" : "Key password, if it has one"} type="password" autoComplete="off" value={pw} onChange={setPw} />
        </div>
        {problem.cert && <p role="alert" className="mt-0 mb-4 text-body-regular" style={{ color: "var(--st-down)" }}>{problem.cert}</p>}
        <Button type="submit" disabled={!ready}>Check and install</Button>
      </form>

      <form className="mt-6 border-t border-separator-border pt-5" onSubmit={(e) => { e.preventDefault(); if (portOk) void move(); }}>
        <h2 className="m-0 mb-1 text-headline-semibold">Port</h2>
        <p className="m-0 mb-4 text-body-regular text-text-secondary">The app checks that the port is free and reopens this page at the new address. Other screens need the new address too. The installer’s Windows Firewall rule covers any port you choose.</p>
        <Input id="p-https" label="HTTPS port" inputMode="numeric" className="mb-4 max-w-40" value={port} isInvalid={!!port && !portOk} errorMessage="Use 1 to 65535." onChange={(v: string) => { setPort(v.replace(/\D/g, "")); setProblem({ ...problem, port: "" }); }} />
        {portOk && +port !== admin!.port && <p className="m-0 mb-4 text-body-regular">New address: <span className="text-body-medium">{address(+port)}</span></p>}
        {problem.port && <p role="alert" className="mt-0 mb-4 text-body-regular" style={{ color: "var(--st-down)" }}>{problem.port}</p>}
        <Button type="submit" variant="secondary" disabled={!portOk || +port === admin!.port}>Change port</Button>
      </form>
      <Password />
    </div>
  );
}

function Password() {
  const [cur, setCur] = useState(""), [pw, setPw] = useState(""), [again, setAgain] = useState(""), [problem, setProblem] = useState("");
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (pw !== again) return setProblem("The two new passwords aren’t the same.");
    try { await api("/api/admin/password", "PUT", { current: cur, password: pw }); setCur(""); setPw(""); setAgain(""); setProblem(""); toast.success("Password changed"); }
    catch (x) { setProblem((x as Error).message); }
  };
  return (
    <form className="mt-6 border-t border-separator-border pt-5" onSubmit={save}>
      <h2 className="m-0 mb-1 text-headline-semibold">Admin password</h2>
      <p className="m-0 mb-4 text-body-regular text-text-secondary">Changing it signs out everyone else.</p>
      <div className="mb-4 grid gap-4 sm:grid-cols-2">
        <Input id="pw-cur" label="Current password" type="password" autoComplete="current-password" value={cur} onChange={setCur} className="sm:col-span-2 sm:w-72" />
        <Input id="pw-new" label="New password" type="password" autoComplete="new-password" value={pw} onChange={setPw} hint="At least 10 characters." />
        <Input id="pw-again" label="New password again" type="password" autoComplete="new-password" value={again} onChange={setAgain} />
      </div>
      {problem && <p role="alert" className="mt-0 mb-4 text-body-regular" style={{ color: "var(--st-down)" }}>{problem}</p>}
      <Button type="submit" variant="secondary" disabled={!cur || !pw || !again}>Change password</Button>
    </form>
  );
}

function Title() {
  const { settings, setSettings, dashboards, dash } = useStore();
  const [title, setTitle] = useState(settings.title), [subtitle, setSubtitle] = useState(settings.subtitle), [page, setPage] = useState(settings.page);
  const problem = pageProblem(page, dashboards.filter((d) => d.id !== dash!.id).map((d) => d.page));
  const changed = title.trim() !== settings.title || subtitle.trim() !== settings.subtitle || page !== settings.page;
  return (
    <form className="max-w-xl" onSubmit={(e) => { e.preventDefault(); if (!title.trim() || problem) return; setSettings({ ...settings, title: title.trim(), subtitle: subtitle.trim(), page }); }}>
      <Head title="General" text="The two lines at the top left of this dashboard, and the address it opens at." />
      <div className="mb-5 flex flex-col gap-4">
        <Input id="d-title" label="Title" isRequired maxLength={60} value={title} onChange={setTitle} />
        <Input id="d-sub" label="Subtitle" maxLength={80} value={subtitle} onChange={setSubtitle} hint="Leave it blank to show only the title." />
        <PageName id="d-page" value={page} problem={problem} onChange={setPage} />
      </div>
      {!problem && page !== settings.page && <p className="m-0 mb-4 text-body-regular text-text-secondary">/{settings.page}.html will stop working. Update any screens and bookmarks that use it.</p>}
      <Button type="submit" disabled={!title.trim() || !!problem || !changed}>Save</Button>
    </form>
  );
}

function SwitchRow({ title, text, on, onChange }: { title: string; text: string; on: boolean; onChange: (v: boolean) => void }) {
  return <div className="flex items-center justify-between gap-4 border-t border-separator-border py-3"><span><span className="block text-body-medium">{title}</span><span className="block text-body-regular text-text-secondary">{text}</span></span><Switch aria-label={title} isSelected={on} onChange={onChange} /></div>;
}

function Tiles() {
  const { settings, setSettings } = useStore();
  return (
    <div className="max-w-2xl">
      <Head title="Display" text="How often this dashboard updates, and which summaries it shows at the top right. Changes here apply right away." />
      <Pick label="Check PRTG every" className="mb-5 w-full sm:w-72" value={settings.refresh} onChange={(v) => setSettings({ ...settings, refresh: v })} options={[["30", "30 seconds"], ["60", "1 minute"], ["120", "2 minutes"], ["300", "5 minutes"]]} />
      <SwitchRow title="This Dashboard’s Sensors" text="Counts only the sensors listed on this dashboard." on={settings.showSummary} onChange={(v) => setSettings({ ...settings, showSummary: v })} />
      <SwitchRow title="All PRTG Sensors" text="Counts every sensor on the PRTG server, listed here or not." on={settings.showAll} onChange={(v) => setSettings({ ...settings, showAll: v })} />
    </div>
  );
}

function Alerts() {
  const { settings, setSettings } = useStore();
  const set = (p: Partial<Settings>) => setSettings({ ...settings, ...p });
  return (
    <div className="max-w-2xl">
      <Head title="Alerts" text="What this dashboard does when a sensor goes down. Changes here apply right away." />
      <div className="mb-5 grid gap-4 sm:grid-cols-2">
        <Pick label="Alert when down for" value={settings.hold} onChange={(v) => set({ hold: v })} options={[["0", "Any length of time"], ["2", "2 minutes"], ["5", "5 minutes"]]} />
      </div>
      <SwitchRow title="Show a red banner" text="Stays at the top of the dashboard until someone dismisses it." on={settings.banner} onChange={(v) => set({ banner: v })} />
      <SwitchRow title="Play a sound" text="Each screen has to allow sound once." on={settings.sound} onChange={(v) => set({ sound: v })} />
      <SwitchRow title="Alert on warnings too" text="Off means only Down sensors raise an alert." on={settings.warnings} onChange={(v) => set({ warnings: v })} />
    </div>
  );
}
