import { useEffect, useState } from "react";
import { ApiError, api } from "./api";
import { clock, useStore, type Item } from "./store";

type Channel = { name: string; points: [number, number][] };
export type Series = { name: string; unit: string; data: { time: string; value: number }[] };

/* Traffic speed comes as bytes per second. Other channels are shown in the unit PRTG reports. */
const isSpeed = (item: Item, name: string) => item.type === "traffic" && /speed/i.test(name);
function series(item: Item, c: Channel): Series {
  const speed = isSpeed(item, c.name);
  return { name: c.name, unit: speed ? "Mbit/s" : "", data: c.points.map(([t, v]) => ({ time: clock(new Date(t * 1000)), value: Math.round((speed ? (v * 8) / 1e6 : v) * 100) / 100 })) };
}
/** Puts the channel people mean first: total speed for traffic, charge for a UPS, response time otherwise. */
function order(item: Item, l: Channel[]) {
  const score = (n: string) => {
    let s = /downtime/i.test(n) ? -10 : 0;
    if (item.type === "traffic") s += (/speed/i.test(n) ? 4 : 0) + (/total/i.test(n) ? 2 : 0) + (/ in\b/i.test(n) ? 1 : 0);
    if (item.section === "ups") s += /charge|capacity/i.test(n) ? 4 : /battery/i.test(n) ? 2 : 0;
    return s + (/time/i.test(n) && !/downtime/i.test(n) ? 1 : 0);
  };
  return [...l].sort((a, b) => score(b.name) - score(a.name));
}

/** The last 24 hours of a sensor. PRTG allows few of these requests, so a refusal is simply tried again. */
export function useHistory(item: Item | undefined) {
  const { settings } = useStore();
  const [got, setGot] = useState<{ id: number; list: Series[]; note: string }>({ id: 0, list: [], note: "" });
  const id = item?.id;
  useEffect(() => {
    if (!item || !id) return;
    let live = true, t: ReturnType<typeof setTimeout>;
    const load = async () => {
      let wait = 30 * 60;
      try {
        const { channels } = await api<{ channels: Channel[] }>(`/api/history?page=${encodeURIComponent(settings.page)}&id=${id}`);
        if (live) setGot({ id, list: order(item, channels).map((c) => series(item, c)), note: channels.length ? "" : "PRTG has no readings for the last 24 hours." });
      } catch (e) {
        wait = e instanceof ApiError && e.status === 503 ? 20 + Math.random() * 20 : 120;
        if (live) setGot((g) => (g.id === id && g.list.length ? g : { id, list: [], note: (e as Error).message }));
      }
      if (live) t = setTimeout(load, wait * 1000);
    };
    void load();
    return () => { live = false; clearTimeout(t); };
  }, [id, settings.page]);
  return got.id === id ? got : { id, list: [], note: "Loading…" };
}
