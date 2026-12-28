import { useEffect, useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader } from "@/components/base/drawer/drawer";
import { EvilAreaChart } from "@/registry/charts/recharts-area-chart";
import { StatusText } from "./status";
import { Select, SelectItem } from "@/components/base/select/select";
import { useHistory } from "./history";
import { ago, placeText, sectionName, useStore, type Item } from "./store";

export function DetailDrawer({ item, onClose }: { item: Item | null; onClose: () => void }) {
  const { items, read, types, settings, canOpen } = useStore();
  const [cur, setCur] = useState<Item | null>(item);
  useEffect(() => { if (item) setCur(item); }, [item]);
  const past = useHistory(item && cur ? cur : undefined);
  const [channel, setChannel] = useState("");
  if (!cur) return null;
  const r = read(cur);
  const line = past.list.find((s) => s.name === channel) ?? past.list[0];
  const label = line ? line.name + (line.unit ? `, ${line.unit}` : "") : "";
  const peers = items.filter((i) => placeText(cur) && i.section === cur.section && placeText(i) === placeText(cur));
  const facts: [string, string][] = [["Last value", r.value], ...(cur.type === "dns" ? [["DNS name", cur.host || "Not set"], ["Resolving", r.status === "up" ? "Yes" : "No"]] as [string, string][] : []), ["Message", r.msg], ...(r.status !== "up" && r.min !== null ? [["In this state for", ago(r.min)]] as [string, string][] : []), ["Type", types.find((t) => t.key === cur.type)?.label ?? cur.type], ["Sensor ID", String(cur.id)]];
  return (
    <Drawer isOpen={!!item} onOpenChange={(o: boolean) => !o && onClose()} size="md" placement="end">
      <DrawerHeader title={cur.label} description={[placeText(cur), sectionName(settings, cur.section)].filter(Boolean).join(" · ")} />
      <DrawerBody>
        <div className="flex flex-col gap-5 text-text-primary">
          <StatusText status={r.status} />
          <dl className="m-0 grid grid-cols-[130px_minmax(0,1fr)] gap-y-2 text-body-regular">
            {facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-text-secondary">{k}</dt><dd className="m-0 tnum">{v}</dd></div>)}
          </dl>
          <div>
            <h3 className="m-0 mb-2 text-body-semibold">Last 24 hours</h3>
            {past.list.length > 1 && <Select aria-label="Channel" className="mb-2" triggerClassName="w-full" selectedKey={line.name} onSelectionChange={(k) => setChannel(String(k))}>{past.list.map((s) => <SelectItem key={s.name} id={s.name} textValue={s.name}>{s.name}</SelectItem>)}</Select>}
            {!line && <p className="m-0 text-body-regular text-text-secondary">{past.note}</p>}
            {line && <p className="m-0 mb-1 text-body-2-regular text-text-secondary">{label}</p>}
            {line && <EvilAreaChart data={line.data} config={{ value: { label, colors: { light: ["#2563eb"], dark: ["#60a5fa"] } } }} className="h-44 w-full" animationType="left-to-right">
              <EvilAreaChart.Grid /><EvilAreaChart.XAxis dataKey="time" interval={Math.max(0, Math.floor(line.data.length / 4) - 1)} /><EvilAreaChart.YAxis width={52} /><EvilAreaChart.Tooltip />
              <EvilAreaChart.Area dataKey="value" variant="gradient" strokeVariant="solid" strokeWidth={2} />
            </EvilAreaChart>}
          </div>
          {peers.length > 1 && (
            <div>
              <h3 className="m-0 mb-1 text-body-semibold">Everything at {placeText(cur)}</h3>
              <ul className="m-0 list-none p-0">
                {peers.map((p) => (
                  <li key={p.uid} className="border-b border-separator-border last:border-0">
                    <button type="button" className="row justify-between gap-3 px-2 py-2.5" style={{ borderRadius: 6, background: p.uid === cur.uid ? "var(--color-background-secondary-default)" : undefined }} onClick={() => setCur(p)}>
                      <span className="min-w-0 truncate text-body-medium">{p.label}</span><StatusText status={read(p).status} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </DrawerBody>
      {canOpen && <DrawerFooter>
        <Button variant="secondary" onClick={() => window.open(`/api/open?page=${encodeURIComponent(settings.page)}&id=${cur.id}`, "_blank", "noopener")}>Open in PRTG</Button>
      </DrawerFooter>}
    </Drawer>
  );
}
