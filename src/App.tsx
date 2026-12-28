import { useEffect, useState, type ReactNode } from "react";
import { RiAlarmWarningFill, RiMoonLine, RiRefreshLine, RiSunLine, RiVolumeUpLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Toaster } from "@/components/base/toast/toast";
import { AdminPage } from "./Admin";
import { useAlerts, useSound, type Alert } from "./alerts";
import { Dashboard } from "./Dashboard";
import { BoardStore, clock, placeText, useBoard, useStore, zone, type Link } from "./store";

const path = location.pathname;
const isAdmin = /^\/admin(\.html)?\/?$/.test(path);

export function App() {
  const [dark, setDark] = useState(() => { try { return localStorage.getItem("noc-theme") !== "light"; } catch { return true; } }); /* a wall screen reads best dark */
  useEffect(() => { document.documentElement.classList.toggle("dark", dark); }, [dark]);
  const theme = <Button variant="secondary" iconOnly leadingIcon={dark ? RiSunLine : RiMoonLine} aria-label={dark ? "Use light theme" : "Use dark theme"} onClick={() => { setDark(!dark); try { localStorage.setItem("noc-theme", dark ? "light" : "dark"); } catch { /* ignore */ } }} />;
  return <>{isAdmin ? <AdminPage theme={theme} /> : <BoardPage page={decodeURIComponent(path.slice(1)).replace(/\.html$/, "")} theme={theme} />}<Toaster /></>;
}

const Note = ({ title, text }: { title: string; text: string }) => <main className="px-5 py-24 text-center"><h1 className="m-0 text-title-1-semibold">{title}</h1><p className="m-0 mt-2 text-body-regular text-text-secondary">{text}</p></main>;

function BoardPage({ page, theme }: { page: string; theme: ReactNode }) {
  const { data, link, now } = useBoard(page);
  useEffect(() => { document.title = data ? data.dashboard.title : "PRTG Dashboards"; }, [data?.dashboard.title]);
  if (link.missing) return <Note title="Page not found" text={`There is no dashboard at ${path}.`} />;
  if (!data) return link.state === "server" ? <Note title="No connection" text="The dashboard server isn’t answering. This page keeps trying." /> : null;
  return <BoardStore data={data}><Board link={link} now={now} theme={theme} /></BoardStore>;
}

function Board({ link, now, theme }: { link: Link; now: number; theme: ReactNode }) {
  const { settings, items, read } = useStore();
  const time = new Date(now), ok = link.state === "ok", ever = link.checked > 0;
  const { alerts, rings, dismiss } = useAlerts(items, read, settings, ok, Math.floor(now / 15_000));
  const sound = useSound(settings.sound, rings);
  const lost = link.state === "server" ? "No connection to the dashboard server" : "No connection to PRTG";
  return (
    <div className="screen">
      <header className="flex flex-wrap items-center gap-x-5 gap-y-2 px-5 pt-2">
        <div className="me-auto max-w-full"><strong className="block text-title-3-semibold break-words">{settings.title}</strong>{settings.subtitle && <span className="block text-body-2-regular text-text-secondary break-words">{settings.subtitle}</span>}</div>
        {sound.blocked && <Button size="small" variant="secondary" leadingIcon={RiVolumeUpLine} onClick={sound.allow}>Allow sound</Button>}
        <div className="flex items-center gap-2 text-body-2-regular text-text-secondary tnum">
          <span className="size-2 rounded-full" style={{ background: ok ? "var(--st-up)" : "var(--st-down)" }} aria-hidden />{ok ? "PRTG connected" : lost}, {ok ? "refresh" : "retry"} in {link.left} s
          <Button size="small" variant="secondary" iconOnly leadingIcon={RiRefreshLine} aria-label="Refresh now" onClick={() => void link.refresh()} />
        </div>
        <time className="text-title-1-semibold tnum">{clock(time, true)}<span className="ms-3 text-body-regular text-text-secondary">{time.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}, {zone(time)}</span></time>
        {theme}
      </header>
      {!ok && ever && (
        <p role="status" className="stale mx-3 mt-2 mb-0 rounded-2xl px-5 py-3 text-body-medium">{lost}. These readings are from {clock(new Date(link.checked * 1000))}{now / 1000 - link.checked > 86_400 ? ` on ${new Date(link.checked * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""} and may have changed.</p>
      )}
      {settings.banner && alerts.length > 0 && <Banner alerts={alerts} onDismiss={dismiss} />}
      {ever || !items.length ? <Dashboard /> : <Note title="Waiting for PRTG" text="There are no readings yet. If this stays, check the PRTG server settings on the admin page." />}
    </div>
  );
}

function Banner({ alerts, onDismiss }: { alerts: Alert[]; onDismiss: () => void }) {
  const [{ item, r, over }] = alerts, rest = alerts.length - 1;
  const what = item.type === "dns" ? `${item.host || `DNS on ${placeText(item)}`} ` : [item.place.replace(/^– /, ""), item.server, item.label, ""].filter((x, n) => x || n === 3).join(" ");
  const state = over ? (item.type === "dns" ? "is resolving again" : "is back up") : r.status === "down" ? (item.type === "dns" ? "is not resolving" : "is down") : r.status === "warn" ? "has a warning" : "is unusual";
  return (
    <div role="alert" className="outage mx-3 mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl px-5 py-3" data-over={over || undefined}>
      <RiAlarmWarningFill className="size-7 shrink-0" aria-hidden />
      <p className="m-0 min-w-0 flex-1 basis-60"><strong className="block text-title-2-semibold break-words">{what}{state}</strong><span className="text-body-regular">{over ? "It was down a moment ago" : r.msg}{rest > 0 ? `, and ${rest} more` : ""}</span></p>
      <Button variant="secondary" onClick={onDismiss}>Dismiss</Button>
    </div>
  );
}
