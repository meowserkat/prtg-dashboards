import { RiAlertFill, RiCheckLine, RiCloseLine, RiPauseLine, RiPulseLine } from "@remixicon/react";
import type { Item, Status } from "./store";
import { useStore } from "./store";

export const STATUS: Record<Status, { label: string; color: string; icon: typeof RiCheckLine }> = {
  down: { label: "Down", color: "var(--st-down)", icon: RiCloseLine },
  warn: { label: "Warning", color: "var(--st-warn)", icon: RiAlertFill },
  unusual: { label: "Unusual", color: "var(--st-unusual)", icon: RiPulseLine },
  ack: { label: "Acknowledged", color: "var(--st-ack)", icon: RiCheckLine },
  pause: { label: "Paused", color: "var(--st-pause)", icon: RiPauseLine },
  up: { label: "Up", color: "var(--st-up)", icon: RiCheckLine },
};
export function Cell({ item, onOpen }: { item: Item; onOpen: (i: Item) => void }) {
  const r = useStore().read(item);
  const M = STATUS[r.status];
  const text = `${item.label}${item.host ? ` (${item.host})` : ""}: ${M.label}, ${r.value}`;
  return (
    <button type="button" className="cell" data-s={r.status} title={text} aria-label={text} onClick={() => onOpen(item)}>
      {r.status !== "up" && <M.icon aria-hidden />}
    </button>
  );
}
export function StatusText({ status }: { status: Status }) {
  const M = STATUS[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-body-medium whitespace-nowrap text-text-primary">
      <M.icon className="size-4 shrink-0" style={{ color: M.color }} aria-hidden />{M.label}
    </span>
  );
}
