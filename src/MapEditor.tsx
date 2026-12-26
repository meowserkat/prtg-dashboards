import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/base/buttons/button";
import { Dashboard } from "./Dashboard";
import { RadioMap } from "./RadioMap";
import { sectionName, usePutTiles, useStore, type Item } from "./store";
import { COLS, GAP, STEP, arrange, place, readTiles, turned, type Edge, type Tiles } from "./tiles";

type Props = { net?: boolean; onOpen: (i: Item) => void };

/** The map on an admin page, where its points can be moved and its tile resized. */
export function MapEditor(props: Props) {
  const { items } = useStore(), list = items.filter((i) => i.section === (props.net ? "net" : "mw"));
  return list.length ? <Editor {...props} list={list} /> : null;
}

function Editor({ net = false, onOpen, list }: Props & { list: Item[] }) {
  const { settings, setSpots, setTiles } = useStore(), put = usePutTiles();
  const map = net ? "net" : "mw", saved = settings.tiles;
  const box = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [found, setFound] = useState<Tiles | null>(null); /* the tiles there are now, read off a hidden copy of the dashboard */
  const [zoom, setZoom] = useState(0); /* how much bigger than on the dashboard the tile is drawn here */
  const [held, setHeld] = useState<{ edge: Edge; x: number; y: number; from: Tiles; now: Tiles } | null>(null);
  const [past, setPast] = useState<(Tiles | null)[]>([]);
  /* A small window stacks the tiles, so their places can't be read off it. */
  const wide = Math.max(1280, window.innerWidth), full = wide - 24 + GAP, small = window.innerWidth < 1280 && !saved;

  useLayoutEffect(() => { const look = new ResizeObserver(() => setRoom(box.current!.clientWidth)); look.observe(box.current!); return () => look.disconnect(); }, []);
  useLayoutEffect(() => { if (!found && stage.current?.querySelector(`[data-tile="${map}"]`)) setFound(readTiles(stage.current)); });

  const at = held?.now ?? (found && (saved ? arrange(saved, Object.keys(found)) : found)), me = at?.[map];
  const size = (t: Tiles) => ({ w: (t[map][2] / COLS) * full - GAP, h: t[map][3] * STEP - GAP });
  const px = at && me ? size(at) : null;
  useLayoutEffect(() => { if (px && room && !zoom) setZoom(Math.min(1.6, room / px.w, 440 / px.h)); });
  const fit = (t: Tiles) => Math.min(zoom || 1, room / size(t).w);
  const scale = px ? fit(held?.from ?? at!) : 1; /* it stays the same during a drag */

  const keep = (t: Tiles) => { setPast((l) => [...l.slice(-29), saved ?? null]); put(t); };
  const same = (a: Tiles, b: Tiles) => JSON.stringify(a) === JSON.stringify(b);
  const drag = (edge: Edge) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => { if (e.button !== 0 || !at) return; e.currentTarget.setPointerCapture(e.pointerId); setHeld({ edge, x: e.pageX, y: e.pageY, from: at, now: at }); },
    onPointerMove: (e: PointerEvent) => { if (held?.edge === edge) setHeld({ ...held, now: place(held.from, map, turned(held.from[map], edge, Math.round((e.pageX - held.x) / scale / (full / COLS)), Math.round((e.pageY - held.y) / scale / STEP))) }); },
    onPointerUp: () => { if (held && !same(held.now, held.from)) keep(held.now); setHeld(null); },
    onPointerCancel: () => setHeld(null),
  });
  const keys = (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d || !at) return;
    e.preventDefault();
    const next = place(at, map, turned(at[map], "se", d[0], d[1]));
    if (!same(next, at)) keep(next);
  };
  return (
    <div ref={box} className="mb-5">
      <section className="panel maptile" data-held={!!held || undefined} aria-label={sectionName(settings, map)} style={px ? { width: px.w * scale, height: px.h * scale } : { height: 380 }}>
        <h2 className="m-0 mb-1.5 pe-[120px] text-headline-semibold">{sectionName(settings, map)}</h2>
        <div className="min-h-0 flex-1"><RadioMap net={net} items={list} onOpen={onOpen} onMove={(p) => setSpots(map, p)} /></div>
        {!small && px && <>
          <span className="grip" data-e="e" {...drag("e")} /><span className="grip" data-e="s" {...drag("s")} />
          <button type="button" className="grip" data-e="se" title="Resize the tile" aria-label="Resize the tile" aria-describedby="map-size" onKeyDown={keys} {...drag("se")} />
        </>}
      </section>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-2">
        <div className="flex-1 basis-80 text-body-2-regular text-text-secondary">
          <p className="m-0">Drag a point to move it, or select it and use the arrow keys. Zoom with the buttons or the mouse wheel, and drag the background to look around. Zooming here doesn’t change the dashboard.</p>
          <p id="map-size" className="m-0 mt-1">{small ? "To change the size of the tile, open this page in a window at least 1280 pixels wide." : <>Drag the right edge, the bottom edge or the blue corner to resize the tile on the dashboard. The other tiles make room.{px && <span className="tnum"> On a screen as wide as this one it is {Math.round(px.w)} by {Math.round(px.h)} pixels.</span>}</>}</p>
        </div>
        <div className="flex gap-2">
          {!small && <Button size="small" variant="secondary" disabled={!past.length} onClick={() => { setTiles(past[past.length - 1]); setPast(past.slice(0, -1)); }}>Undo resize</Button>}
          <Button size="small" variant="secondary" disabled={!settings.spots?.[map]} onClick={() => setSpots(map, null)}>Arrange automatically</Button>
        </div>
      </div>
      {!found && <div ref={stage} className="offstage" style={{ width: wide }} inert aria-hidden><Dashboard /></div>}
    </div>
  );
}
