// Checks the rules behind the maps and the problems tile, without a browser.
import assert from "node:assert/strict";
import { createServer } from "vite";
const v = await createServer({ root: new URL("..", import.meta.url).pathname.replace(/^\/(\w:)/, "$1"), server: { middlewareMode: true, ws: false }, appType: "custom", logLevel: "error" });
try {
  const { linksOf } = await v.ssrLoadModule("/src/RadioMap.tsx"), { renamePlace, onDevice, typeFor, makeServer, groupBy, placeText, placesOf } = await v.ssrLoadModule("/src/store.tsx"), { layout } = await v.ssrLoadModule("/src/mapLayout.ts"), { headline } = await v.ssrLoadModule("/src/Dashboard.tsx");
  const radio = (id, label, end) => ({ uid: `s${id}`, section: "mw", place: "North ↔ South", id, label, type: "radio", end });
  const north = radio(1, "North", "A"), south = radio(2, "South", "B"), third = radio(3, "Signal"), read = (i) => ({ status: i.id === 2 ? "down" : "up" });
  const link = (l) => linksOf(l, read).map((x) => [x.na, x.nb, x.state]);
  for (const l of [[north, south], [north, south, third], [third, south, north]]) assert.deepEqual(link(l), [["North", "South", "warn"]], "a third sensor never hides a radio");
  assert.deepEqual(link([north, { ...south, end: undefined }]), [["North", "South", "warn"]], "a radio saved without an end counts");
  assert.deepEqual(link([south, third, { ...third, uid: "s4" }]).length, 1); assert.deepEqual(link([south]), [], "one radio is no link");

  assert.deepEqual(renamePlace([south], "South", "Hill").map((i) => [i.place, i.label]), [["North ↔ Hill", "Hill"]], "the other site keeps its name");
  assert.deepEqual(renamePlace([north, south], "North", "Hill").map((i) => [i.place, i.label]), [["Hill ↔ South", "Hill"], ["Hill ↔ South", "South"]]);
  assert.equal(renamePlace([{ ...south, place: "Backbone" }], "South", "Hill")[0].place, "Backbone", "a link's own name stays");

  const app = { uid: "a", section: "xapp", place: "App Server", id: 9, label: "Ping", type: "ping" }, [made] = makeServer([app], "App Server");
  assert.deepEqual([made.place, made.server, placeText(made), placesOf([made], "location")], ["", "App Server", "App Server", []], "a server is no location");
  assert.equal(makeServer([app, { ...app, section: "wan", place: "App Server – Cable" }], "App Server"), null, "a circuit's site stays a location"); assert.equal(makeServer([{ ...made, place: "Hall" }], "Hall"), null, "a server's own location stays one");
  const hall = { ...made, place: "Hall" }; assert.equal(placeText(hall), "App Server, Hall"); assert.equal(groupBy([hall, { ...hall, server: "Web Server" }, { ...hall, id: 10 }]).length, 2, "servers in one location stay apart");
  assert.equal(renamePlace([hall], "Hall", "Depot")[0].server, "App Server");

  const found = { 1: { id: 1, name: "Disk 10", parent: 7 }, 2: { id: 2, name: "Disk 9", parent: 7 }, 3: { id: 3, name: "Ping", parent: 8 }, 4: { id: 4, name: "Old" } };
  assert.deepEqual(onDevice(found, 7).map((r) => r.id), [2, 1]); assert.deepEqual(onDevice(found, 0), [], "no ID finds nothing");
  const types = [["switch", "Switch"], ["generic", "Device"], ["ping", "Ping"], ["dns", "DNS"], ["service", "Service"], ["traffic", "Traffic"]].map(([key, label]) => ({ key, label })), type = (type, name, l = types) => typeFor({ type, name }, l);
  assert.deepEqual([type("Ping", "x"), type("SNMP Traffic 64bit", "Port 1"), type("WMI Service", "DNS Server"), type("DNS v2", "x"), type("Script", "Ping Hub")], ["ping", "traffic", "service", "dns", "ping"]);
  assert.equal(type("Script", "DNS Server"), "generic", "only PRTG's own type makes it a DNS sensor"); assert.equal(type("Shipping", "x"), "generic", "whole words only"); assert.equal(type("Script", "x", []), "generic");

  assert.deepEqual(headline(0, 0, 0), ["All Clear", "Every active sensor is up"]);
  assert.deepEqual(headline(0, 0, 1), ["Nothing New Is Down", "1 acknowledged"]);
  assert.deepEqual(headline(0, 1, 0), ["Nothing Is Down", "1 needs a look"]);
  assert.deepEqual(headline(2, 3, 1), ["2 Sensors Down", "3 more need a look, 1 acknowledged"]);
  assert.deepEqual(headline(1, 0, 0), ["1 Sensor Down", "Nothing else needs a look"]);

  let seed = 5; const rnd = (n) => (seed = (seed * 16807) % 2147483647) % n, edges = [];
  for (let i = 1; i < 30; i++) edges.push([`Site ${rnd(i)}`, `Site ${i}`]);
  for (let i = 0; i < 6; i++) { const a = rnd(30), b = rnd(30); if (a !== b) edges.push([`Site ${a}`, `Site ${b}`]); }
  const t = Date.now(), pos = layout(edges), took = Date.now() - t;
  assert.equal(Object.keys(pos).length, 30); assert.ok(took < 5000, `a large map took ${took} ms`);
  console.log(`ok   rules of the maps and the problems tile (30 sites arranged in ${took} ms)`);
} finally { await v.close(); }
