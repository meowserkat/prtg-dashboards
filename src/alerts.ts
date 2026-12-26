import { useEffect, useRef, useState } from "react";
import type { Item, Settings, Shown } from "./store";

export type Alert = { item: Item; r: Shown; over: boolean };
type Seen = { from: number; told: boolean; closed: boolean; r: Shown };

/** Decides which sensors deserve the banner and the sound.
 *  A problem alerts once, after lasting as long as the dashboard asks for. Problems
 *  that were already old when the page opened are on the board but don't alert. */
export function useAlerts(items: Item[], read: (i: Item) => Shown, settings: Settings, ready: boolean, tick: number) {
  const seen = useRef(new Map<number, Seen>());
  const first = useRef(true);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [rings, setRings] = useState(0);
  const update = () => {
    const now = Date.now(), hold = (parseInt(settings.hold) || 0) * 60_000, by = new Map([...items].sort((a, b) => Number(b.section === "net") - Number(a.section === "net")).map((i) => [i.id, i])) /* the entry off the Network Map names the sensor best */;
    let ring = false;
    for (const [id, i] of by) {
      const r = read(i), bad = r.status === "down" || (settings.warnings && (r.status === "warn" || r.status === "unusual")), old = seen.current.get(id);
      if (!bad) {
        if (old && (!old.told || old.closed || r.status !== "up")) seen.current.delete(id); /* paused or acknowledged: someone knows */
        else if (old) old.r = r;
        continue;
      }
      let s = old;
      if (!s || (s.r.status === "up")) {
        const from = r.min === null ? now : now - r.min * 60_000;
        const stale = first.current && (r.min === null || now - from > hold + 5 * 60_000);
        s = { from, told: stale, closed: stale, r };
        seen.current.set(id, s);
      }
      s.r = r;
      if (!s.told && now - s.from >= hold) { s.told = true; ring = true; }
    }
    for (const id of seen.current.keys()) if (!by.has(id)) seen.current.delete(id);
    first.current = false;
    if (ring) setRings((n) => n + 1);
    const l: Alert[] = [];
    seen.current.forEach((s, id) => { if (s.told && !s.closed) l.push({ item: by.get(id)!, r: s.r, over: s.r.status === "up" }); });
    setAlerts(l.sort((a, b) => Number(a.over) - Number(b.over)));
  };
  useEffect(() => { if (ready) update(); }, [read, ready, tick, settings.hold, settings.warnings]);
  const dismiss = () => { seen.current.forEach((s, id) => { if (s.r.status === "up") seen.current.delete(id); else if (s.told) s.closed = true; }); setAlerts([]); };
  return { alerts, rings, dismiss };
}

/** Browsers keep a page silent until someone clicks on it once. */
export function useSound(on: boolean, rings: number) {
  const ctx = useRef<AudioContext | null>(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!on) return setBlocked(false);
    ctx.current ??= new AudioContext();
    const c = ctx.current, check = () => setBlocked(c.state !== "running");
    check(); c.addEventListener("statechange", check);
    return () => c.removeEventListener("statechange", check);
  }, [on]);
  const play = () => {
    const c = ctx.current; if (!c || c.state !== "running") return;
    [880, 660, 880].forEach((f, k) => {
      const o = c.createOscillator(), g = c.createGain(), at = c.currentTime + k * 0.28;
      o.frequency.value = f; g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.25, at + 0.02); g.gain.exponentialRampToValueAtTime(0.001, at + 0.25);
      o.connect(g).connect(c.destination); o.start(at); o.stop(at + 0.26);
    });
  };
  useEffect(() => { if (on && rings) play(); }, [rings]);
  return { blocked, allow: async () => { await ctx.current?.resume(); play(); } };
}
