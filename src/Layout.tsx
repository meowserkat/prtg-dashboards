import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/base/buttons/button";
import { Head } from "./Admin";
import { Dashboard } from "./Dashboard";
import { GAP, STEP, COLS, FILLS, MIN_H, arrange, height, place, readTiles, turned, type Edge, type Tiles } from "./tiles";
import { sectionName, usePutTiles, useStore } from "./store";

const HEADER = 57; /* the bar with the name and the clock, above the tiles on the dashboard */

/** The dashboard as it is, with every tile in a frame to move and resize it by. */
export function Layout() {
  const { settings, items, setTiles } = useStore(), put = usePutTiles();
  const box = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [auto, setAuto] = useState<Tiles | null>(null); /* the automatic arrangement, read off the page */
  const [held, setHeld] = useState<{ key: string; edge: Edge; x: number; y: number; from: Tiles; now: Tiles } | null>(null);
  const [past, setPast] = useState<(Tiles | null)[]>([]);
  const [tall, setTall] = useState(0);
  const saved = settings.tiles;
  const wide = Math.max(1280, window.innerWidth), scale = room / wide;

  useLayoutEffect(() => {
    const look = new ResizeObserver(() => { if (box.current) setRoom(box.current.clientWidth); if (stage.current) setTall(stage.current.offsetHeight); });
    if (box.current) look.observe(box.current);
    if (stage.current) look.observe(stage.current);
    return () => look.disconnect();
  }, [items.length > 0]);

  /* Without a saved layout, the first drag starts from where the tiles are now. */
  const start = () => readTiles(stage.current!, scale);
  useLayoutEffect(() => { if (saved) setAuto(null); else if (scale && items.length && !auto) setAuto(start()); });

  const shown = held?.now ?? saved ?? auto ?? undefined;
  const keep = (t: Tiles | null) => { setPast((l) => [...l.slice(-29), saved ?? null]); put(t); };
  const undo = () => { const last = past[past.length - 1]; setPast(past.slice(0, -1)); setAuto(null); setTiles(last); };

  const drag = (key: string, edge: Edge, at: Tiles) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => { if (e.button !== 0) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); setHeld({ key, edge, x: e.pageX, y: e.pageY, from: at, now: at }); },
    onPointerMove: (e: PointerEvent) => {
      if (held?.key !== key || held.edge !== edge) return;
      const col = (wide - 24 + GAP) / COLS;
      const next = place(held.from, key, turned(held.from[key], edge, Math.round((e.pageX - held.x) / scale / col), Math.round((e.pageY - held.y) / scale / STEP)));
      setHeld({ ...held, now: next });
    },
    onPointerUp: () => { if (held && JSON.stringify(held.now) !== JSON.stringify(held.from)) keep(held.now); setHeld(null); },
    onPointerCancel: () => setHeld(null),
  });
  const keys = (key: string, at: Tiles) => (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    let next = at;
    /* One step up or down can be too little to get past a neighbor, so it goes on until something changes. */
    for (let n = 1; n <= 60 && JSON.stringify(next) === JSON.stringify(at); n++) next = place(at, key, turned(at[key], e.shiftKey ? "se" : "move", d[0] * n, d[1] * n));
    if (JSON.stringify(next) !== JSON.stringify(at)) keep(next);
  };
  const names: Record<string, string> = { problems: "Current Problems", summary: "This Dashboard’s Sensors", all: "All PRTG Sensors" };
  const frame = (key: string, at: Tiles) => {
    const name = names[key] ?? sectionName(settings, key);
    return (
      <>
        <button type="button" className="frame" aria-label={`Move ${name}`} aria-describedby="tile-keys" data-held={held?.key === key || undefined} onKeyDown={keys(key, at)} {...drag(key, "move", at)} />
        {(["e", "w", "s", "se"] as const).map((edge) => <span key={edge} className="grip" data-e={edge} title={edge === "se" ? `Resize ${name}` : undefined} {...drag(key, edge, at)} />)}
      </>
    );
  };
  /** Makes each tile as tall as what is in it. */
  const trim = () => {
    const at = { ...(shown ?? start()) };
    for (const el of stage.current!.querySelectorAll<HTMLElement>(".tile")) {
      const k = el.dataset.key!, panel = el.querySelector<HTMLElement>(".panel");
      if (FILLS.includes(k) || !panel || !at[k]) continue;
      el.style.height = "auto"; panel.style.height = "auto";
      at[k] = [at[k][0], at[k][1], at[k][2], Math.max(MIN_H, Math.ceil((panel.offsetHeight + GAP) / STEP))];
      el.style.height = ""; panel.style.height = "";
    }
    keep(arrange(at, Object.keys(at)));
  };
  const fold = window.innerHeight - HEADER;

  return (
    <>
      <Head title="Tile Layout" text="Drag a tile to move it. Drag its edges or its bottom right corner to resize it. The other tiles make room, and the dashboard changes right away." />
      {!items.length ? <p className="py-6 text-center text-body-regular text-text-secondary">Nothing to arrange yet. Tiles show up here once this dashboard has sensors.</p> : <>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button size="small" variant="secondary" disabled={!past.length} onClick={undo}>Undo</Button>
          <Button size="small" variant="secondary" onClick={trim}>Trim empty space</Button>
          <Button size="small" variant="secondary" disabled={!saved} onClick={() => { setAuto(null); keep(null); }}>Arrange automatically</Button>
          <p id="tile-keys" className="m-0 ms-1 flex-1 basis-72 text-body-2-regular text-text-secondary">With the keyboard: the arrow keys move the selected tile, and Shift with an arrow key resizes it.</p>
        </div>
        <div ref={box} className="preview" style={{ height: (shown ? Math.max(height(shown) + 20, tall) : tall) * scale || undefined }}>
          <div ref={stage} className="stage" style={{ width: wide, transform: `scale(${scale || 1})` }}>
            <Dashboard layout={shown} frame={shown && frame} />
            {tall > fold && <div className="fold" style={{ top: fold }}><span>The bottom of a screen the size of this one</span></div>}
          </div>
        </div>
      </>}
    </>
  );
}
