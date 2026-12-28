// Drives the real program in a browser against the stand-in PRTG. See run.sh.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const [app, prtg, shots] = [process.env.APP, process.env.PRTG, process.env.SHOTS];
let failed = 0;
const ok = (n, v) => { if (!v) failed++; console.log(v ? "ok  " : "FAIL", n); };
const set = (q) => execFileSync("curl", ["-sk", `https://127.0.0.1:${prtg}/set?${q}`]);
const b = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox", "--autoplay-policy=user-gesture-required"] });
const ctx = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1366, height: 900 }, timezoneId: "America/Chicago" });
const p = await ctx.newPage(); p.setDefaultTimeout(6000);
const errors = []; p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
const B = (name, exact = true) => p.getByRole("button", { name, exact });
const shot = (n, full) => p.screenshot({ path: `${shots}/${n}.png`, fullPage: full });
const seen = (t) => p.getByText(t).first().waitFor({ timeout: 6000 }).then(() => true, () => false);
const seedDevice = () => { const l = JSON.parse(readFileSync(new URL("../server/seed.json", import.meta.url))).items.filter((i) => i.section === "device"); return l.filter((i) => i.place === l[0].place); };
const step = async (n, f) => { try { await f(); } catch (e) { failed++; console.log("FAIL", n, String(e.message).split("\n").slice(0, 3).join(" ")); await shot("fail-" + n); } };

await step("setup", async () => {
  await p.goto(`${app}/dashboard1.html`); ok("not set up yet", await seen("Waiting for PRTG"));
  await p.goto(`${app}/admin`); await p.locator("#pw").fill("a good long one"); await p.locator("#pw2").fill("different one"); await B("Create password").click(); ok("mismatch caught", await seen("aren’t the same"));
  await p.locator("#pw").fill("a good long one"); await p.locator("#pw2").fill("a good long one"); await shot("setup"); await B("Create password").click();
  await p.getByRole("heading", { name: "All Dashboards" }).waitFor();
});
await step("prtg", async () => {
  await B("PRTG Server").click(); await p.locator("#host").fill("127.0.0.1"); await p.locator("#port").fill(prtg); await p.locator("#apikey").fill("wrong");
  await B("Test connection").click(); ok("asks about the certificate", await seen("Trust the PRTG server’s certificate?")); await shot("trust"); await B("Trust it").click(); ok("wrong key refused", await seen("PRTG refused the API key.")); ok("key in the address is a choice", await seen("Send the key in the web address"));
  await p.locator("#apikey").fill("demo-key"); await B("Save").click(); ok("saved", await seen(/Connected\. PRTG 26\.4/)); ok("key field emptied", (await p.locator("#apikey").inputValue()) === ""); await shot("prtg");
  await p.reload(); ok("connected line", await seen(/reading 1,2\d\d sensors/));
});
await step("board", async () => {
  await p.goto(`${app}/dashboard1.html`); ok("two down", await seen("2 Sensors Down")); ok("title", (await p.title()) === "Network Dashboard"); ok("no admin link", !(await p.getByRole("link", { name: /admin/i }).count()));
  ok("no banner for old problems", !(await p.getByRole("alert").count())); ok("times", await p.getByText("14 min", { exact: true }).first().isVisible());
  await p.waitForTimeout(2500); ok("charts", (await p.locator('section[aria-label="Internet Circuits"] path.recharts-area-area').count()) >= 3); await shot("board", true);
  await p.setViewportSize({ width: 1920, height: 1080 }); await p.waitForTimeout(600); await shot("board-1920"); ok("fits 1080p", await p.evaluate(() => document.documentElement.scrollHeight <= 1080 && document.documentElement.scrollWidth <= 1920));
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(400); ok("phone fits", await p.evaluate(() => document.documentElement.scrollWidth <= 390)); await shot("board-phone"); await p.setViewportSize({ width: 1366, height: 900 });
  await p.locator('section[aria-label="UPS"] button').first().click(); ok("details", await seen("Battery Charge")); await p.waitForTimeout(1500); await shot("detail");
  { const v = await b.newContext({ ignoreHTTPSErrors: true }); const q = await v.newPage(); await q.goto(`${app}/dashboard1.html`); await q.locator('section[aria-label="UPS"] button').first().click(); await q.getByText("Last 24 hours").last().waitFor(); ok("viewers can’t open PRTG", !(await q.getByRole("button", { name: "Open in PRTG" }).count()) && (await q.request.get(`${app}/api/open?page=dashboard1&id=1`, { maxRedirects: 0 })).status() === 403); await v.close(); }
  const [tab] = await Promise.all([ctx.waitForEvent("page"), B("Open in PRTG").click()]); await tab.waitForLoadState(); ok("opens PRTG", tab.url().includes("/sensor.htm?id=")); await tab.close(); await p.keyboard.press("Escape"); await p.waitForTimeout(500);
});
await step("alerts", async () => {
  await p.waitForTimeout(9000); set("id=50004&s=5"); await B("Refresh now").click(); ok("banner", await seen("Warehouse Firewall is down")); ok("three down", await seen("3 Sensors Down")); await shot("banner");
  await p.waitForTimeout(10500); set("id=50004&s=3"); await B("Refresh now").click(); ok("recovery shown", await seen("Warehouse Firewall is back up")); await B("Dismiss").click(); ok("dismissed", !(await p.getByRole("alert").count()));
  await p.waitForTimeout(10500); set("broken=1"); await B("Refresh now").click(); ok("stale notice", await seen(/These readings are from \d\d:\d\d/)); ok("readings stay", await p.getByText("2 Sensors Down").isVisible()); await shot("stale"); set("broken=0");
});
await step("admin", async () => {
  await p.goto(`${app}/admin#admin-d1-sensors`); await B("Add sensor").click(); const d = p.getByRole("dialog");
  await d.getByLabel("Sensor ID").fill("77"); ok("unknown ID", await seen("PRTG has no sensor with this ID.")); await d.getByLabel("Sensor ID").fill("20005"); ok("known ID", await seen("In PRTG: Ping 20005, Other device."));
  await p.locator("#s-name").fill("Annex switch"); await d.getByRole("button", { name: /Location$/ }).last().click(); await p.getByRole("option", { name: "New location…" }).click(); await p.locator("#s-place").fill("Annex"); await shot("add"); await d.getByRole("button", { name: "Add sensor" }).click();
  await p.waitForTimeout(1500); await p.goto(`${app}/dashboard1.html`); ok("sensor on the board", await p.getByRole("heading", { name: "Annex" }).isVisible());
  await p.goto(`${app}/admin`); await B("Add dashboard").click(); await p.locator("#n-title").fill("Second"); await p.locator("#n-page").fill("second"); await p.getByRole("dialog").getByRole("button", { name: "Add dashboard" }).click(); await p.waitForTimeout(1200);
  await p.goto(`${app}/second.html`); ok("new dashboard", await seen("Nothing on this dashboard yet")); const r = await p.goto(`${app}/nope.html`); ok("404", r.status() === 404 && (await seen("Page not found")));
  await p.goto(`${app}/`); ok("bare address shows no dashboard", (await seen("There’s no page at this address")) && !(await p.getByRole("link").count()) && !(await p.content()).includes("PRTG")); await shot("bare");
  await p.goto(`${app}/admin#admin-d1-tiles`); await p.locator("label").filter({ has: p.getByRole("switch", { name: "This Dashboard’s Sensors" }) }).click(); await p.waitForTimeout(1200); await p.goto(`${app}/dashboard1.html`); ok("summary tile", await seen("This Dashboard’s Sensors"));
  await p.goto(`${app}/admin#admin-d1-alerts`); await p.locator("label").filter({ has: p.getByRole("switch", { name: "Play a sound" }) }).click(); await p.waitForTimeout(1200); await p.addInitScript(() => { Object.defineProperty(AudioContext.prototype, "state", { get() { return this.woken ? "running" : "suspended"; } }); AudioContext.prototype.resume = async function () { this.woken = true; this.dispatchEvent(new Event("statechange")); }; }); /* the test browser never blocks sound itself */ await p.goto(`${app}/dashboard1.html`); await B("Allow sound").click(); await p.waitForTimeout(400); ok("sound allowed once", !(await B("Allow sound").count()));
});
await step("network map", async () => {
  await p.setViewportSize({ width: 1366, height: 900 }); await p.goto(`${app}/admin#admin-d1-map`); ok("map page empty", await seen("No links yet"));
  const d = p.getByRole("dialog"), end = async (k, name, id) => { await d.locator(`#net-n${k}`).fill(name); await d.locator(`#net-i${k}`).fill(String(id)); };
  const add = async (a, ai, z, zi) => { await B("Add link").first().click(); await end(0, a, ai); await end(1, z, zi); await d.getByRole("button", { name: "Add link" }).click(); await d.waitFor({ state: "detached" }); };
  const seed = JSON.parse(readFileSync(new URL("../server/seed.json", import.meta.url))).items, ids = seed.filter((i) => i.section === "device").map((i) => i.id);
  await add("Core 1", ids[0], "Edge A", ids[1]); await add("Core 1", ids[0], "Edge B", ""); await add("Core 1", ids[0], "Edge C", ids[2]);
  ok("three links listed", (await p.getByRole("button", { name: /^Edit Core 1/ }).count()) === 3); ok("one end may have no sensor", await seen("Edge B: no sensor"));
  await B("Add link").click(); await end(0, "Edge A", ids[1]); await end(1, "Core 1", ids[0]); ok("same link twice refused", (await seen("already have a link")) && (await d.getByRole("button", { name: "Add link" }).isDisabled()));
  await d.getByRole("button", { name: /First point/ }).click(); await p.getByRole("option", { name: "Edge C (on the map)" }).click(); ok("picking a point fills it in", (await d.locator("#net-i0").inputValue()) === String(ids[2]));
  await d.getByRole("button", { name: /Second point/ }).click(); await p.getByRole("option").filter({ hasNotText: /on the map|Something else/ }).first().click(); ok("picking a sensor fills it in", Number(await d.locator("#net-i1").inputValue()) > 0 && (await d.locator("#net-n1").inputValue()) !== ""); await shot("netform"); await B("Cancel").click();
  await B("Edit Core 1 ↔ Edge B").click(); await d.locator("#net-n0").fill("Main switch"); ok("offers to rename everywhere", await seen("Rename Core 1 on its other links too")); await d.getByRole("button", { name: "Save" }).click(); ok("renamed on all links", (await p.getByRole("button", { name: /^Edit Main switch/ }).count()) === 3); await shot("netadmin", true);
  await p.waitForTimeout(1200); await p.goto(`${app}/dashboard1.html`); const map = p.locator('section[aria-label="Network Map"]'); ok("own section on the board", await map.getByText("3 links").isVisible());
  set(`id=${ids[1]}&s=5`); await p.waitForTimeout(10500); await B("Refresh now").click(); await p.waitForTimeout(800); ok("one end down is a warning", (await map.locator("title", { hasText: "Edge A down" }).count()) === 1); await shot("netboard", true);
  await p.setViewportSize({ width: 1920, height: 1080 }); await p.waitForTimeout(400); ok("outage bar fits 1080p", await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight)); await shot("net-bar"); await B("Dismiss").click();
  for (const [w, h] of [[1920, 950], [1745, 900], [1920, 1080]]) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(500); ok(`both maps fit ${w}x${h}`, await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth)); await shot(`net-${w}`); }
  for (const i of ids.slice(3, 11)) set(`id=${i}&s=5`); await p.setViewportSize({ width: 1745, height: 900 }); await p.waitForTimeout(9500); await B("Refresh now").click(); await B("Dismiss").click(); await p.waitForTimeout(500);
  ok("long list scrolls in its tile", await p.evaluate(() => { const l = document.querySelector(".plist"); return l.scrollHeight > l.clientHeight + 20 && document.documentElement.scrollHeight <= innerHeight; })); await shot("net-many");
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(400); ok("phone lists the links", (await map.getByRole("button", { name: "Warning Main switch ↔ Edge A" }).isVisible()) && (await p.evaluate(() => document.documentElement.scrollWidth <= 390))); await p.setViewportSize({ width: 1366, height: 900 });
  for (const i of ids.slice(1, 11)) set(`id=${i}&s=3`);
  await p.goto(`${app}/admin#admin-d1-map`); await B("Remove Main switch ↔ Edge C").click(); ok("removed", (await p.getByRole("button", { name: /^Edit Main switch/ }).count()) === 2); await p.waitForTimeout(1200);
});
await step("dashboard menu and link locations", async () => {
  await p.goto(`${app}/admin#admin-d1-places`); await p.getByRole("heading", { name: "Locations", exact: true }).first().waitFor(); ok("no dropdown on locations", !(await p.getByRole("button", { name: /Show/ }).count()));
  for (const [n, t] of [["Microwave Links", "↔"], ["Internet Circuits", " – "]]) { await p.locator(".nav-sub").getByRole("button", { name: n, exact: true }).click(); await p.getByRole("heading", { name: n, exact: true }).first().waitFor(); const rows = await p.locator("main li").allInnerTexts(); ok(`${n} has its own page`, rows.length > 0 && rows.every((r) => r.includes(t))); await shot(`page-${n}`); }
  const d = p.getByRole("dialog"); ok("no servers page", !(await p.locator(".nav-sub").getByRole("button", { name: "Servers", exact: true }).count()));
  const seed = JSON.parse(readFileSync(new URL("../server/seed.json", import.meta.url))).items, site = seed.find((i) => i.section === "device").place, other = seed.find((i) => i.section === "device" && i.place !== site).place;
  const opts = async (side) => { await p.waitForFunction(() => !document.querySelector("[role=listbox]")); await d.getByRole("button", { name: new RegExp(`${side} point`) }).click(); await p.getByRole("option", { name: "Something else…" }).waitFor(); const l = await p.getByRole("option").allInnerTexts(); await p.keyboard.press("Escape"); return l; };
  const closed = () => p.waitForFunction(() => !document.querySelector("[role=listbox]")); /* lists fade out */
  const at = async (side, name) => { await closed(); await d.getByRole("button", { name: new RegExp(`${side} location`) }).click(); await p.getByRole("option", { name, exact: true }).click(); };
  await p.goto(`${app}/admin#admin-d1-map`); await B("Add link").click(); const all = await opts("First"); await at("First", site); const some = await opts("First");
  ok("no location lists every point", all.length > 20); ok("a location narrows the list", some.length > 3 && some.length < 60 && some.slice(0, -1).every((o) => o.includes(site) || o.includes("(on the map)"))); ok("the other side keeps its full list", (await opts("Second")).length === all.length);
  await d.getByRole("button", { name: /First point/ }).click(); await p.getByRole("option").filter({ hasNotText: /on the map|Something else/ }).first().click(); ok("point filled in", (await d.locator("#net-n0").inputValue()).startsWith(site)); await shot("netform-location");
  await at("First", other); ok("a point from elsewhere is cleared", (await d.locator("#net-n0").inputValue()) === ""); await d.locator("#net-n0").fill("Lab switch"); await d.locator("#net-i0").fill("20001");
  await at("Second", site); await d.locator("#net-n1").fill("Far end"); await d.getByRole("button", { name: "Add link" }).click(); await d.waitFor({ state: "detached" }); await p.waitForTimeout(1300); await p.reload();
  await B("Edit Lab switch ↔ Far end").click(); ok("both locations are kept", (await d.getByRole("button", { name: /First location/ }).innerText()).includes(other) && (await d.getByRole("button", { name: /Second location/ }).innerText()).includes(site)); ok("typed point is listed at its location", (await opts("First")).includes("Lab switch (on the map)")); await B("Cancel").click();
  await p.goto(`${app}/admin#admin-d1-places`); await p.locator("main li").filter({ hasText: other }).first().getByRole("button", { name: "Rename" }).click(); await p.locator("#rename").fill("Renamed place"); await B("Save").click(); await p.waitForTimeout(1300);
  await p.goto(`${app}/admin#admin-d1-map`); await B("Edit Lab switch ↔ Far end").click(); ok("a renamed location follows", (await d.getByRole("button", { name: /First location/ }).innerText()).includes("Renamed place")); await B("Cancel").click(); await B("Remove Lab switch ↔ Far end").click(); await p.waitForTimeout(1300);
});
await step("sections", async () => {
  const d = p.getByRole("dialog"), nav = () => p.goto(`${app}/admin#admin-d1-sections`), panel = (n) => p.locator(`section[aria-label="${n}"]`), board = async () => { await p.waitForTimeout(1300); await p.goto(`${app}/dashboard1.html`); await p.getByRole("heading", { name: "This Dashboard’s Sensors" }).waitFor(); };
  await nav(); await p.getByRole("heading", { name: "Sections", exact: true }).waitFor(); ok("built-in sections listed", (await p.locator("main li").count()) === 9);
  ok("DNS sensors of other sections counted", await p.locator("main li").filter({ hasText: "DNS Resolution" }).getByText("1 sensor").isVisible());
  const make = async (n, list) => { await B("Add section").first().click(); await d.locator("#sec-name").fill(n); if (list) { await d.getByRole("button", { name: /Show sensors as/ }).click(); await p.getByRole("option", { name: "List with readings" }).click(); } await d.getByRole("button", { name: "Add section" }).click(); await d.waitFor({ state: "detached" }); };
  await make("cameras"); ok("name gets a capital", await seen("Cameras")); await make("Door Access", true);
  await B("Add section").click(); await d.locator("#sec-name").fill("ups"); ok("same name refused", (await seen("Another section has that name")) && (await d.getByRole("button", { name: "Add section" }).isDisabled())); await shot("section-form"); await B("Cancel").click();
  const sensor = async (n, id, name) => { await B(`Add sensor to ${n}`).click(); await d.locator("#s-id").fill(String(id)); await d.locator("#s-name").fill(name); await d.getByRole("button", { name: /Location/ }).last().click(); await p.getByRole("option").nth(1).click(); await d.getByRole("button", { name: "Add sensor" }).click(); await d.waitFor({ state: "detached" }); };
  await sensor("Cameras", 20002, "Lobby"); await sensor("Cameras", 20003, "Garage"); await sensor("Door Access", 20004, "Front Door"); await shot("sections", true);
  await board(); ok("own sections on the board", (await panel("Cameras").getByText("2 of 2 up").isVisible()) && (await panel("Door Access").getByText("Front Door").isVisible())); if (await B("Dismiss").count()) await B("Dismiss").click(); await p.setViewportSize({ width: 1920, height: 1080 }); await p.waitForTimeout(500); ok("still fits 1080p", await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight)); await shot("sections-board"); await p.setViewportSize({ width: 1366, height: 900 });
  ok("tile names start with capitals", (await p.locator("main h1, main h2").allInnerTexts()).every((t) => t.split(" ").every((w) => /^[A-Z0-9]/.test(w))));
  await nav(); await B("Edit UPS").click(); await d.locator("#sec-name").fill("Battery Backup"); await B("Save").click(); await B("Remove SCADA").click(); await p.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click(); await p.getByRole("alertdialog").waitFor({ state: "detached" });
  await board(); ok("renamed", await panel("Battery Backup").isVisible()); ok("removed", !(await panel("SCADA").count())); ok("its problems are gone too", !(await p.getByText("PLC 03").count()));
  await nav(); await B("Add section").click(); await d.getByRole("button", { name: /^New section|Section/ }).first().click(); await p.getByRole("option", { name: "SCADA" }).click(); await d.getByRole("button", { name: "Add section" }).click(); await d.waitFor({ state: "detached" }); await board(); ok("brought back with its sensors", await panel("SCADA").getByText(/of 4 up/).isVisible());
  await nav(); await B("Edit Battery Backup").click(); await d.locator("#sec-name").fill("UPS"); await B("Save").click(); await B("Remove Cameras").click(); await p.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click(); await p.getByRole("alertdialog").waitFor({ state: "detached" }); await board(); ok("own section removed", !(await panel("Cameras").count()));
  const loc = seedDevice(); set(`id=${loc[0].id}&s=5`); set(`id=${loc[1].id}&s=5`); set("id=20004&s=10"); await p.waitForTimeout(9000); await B("Refresh now").click(); await p.waitForTimeout(800); ok("reading next to the status", /^Unusual \d+ ms$/.test(await panel("Door Access").locator("li button > span").last().innerText())); set("id=20004&s=3"); ok("location shows the number down", await panel("Locations").getByText("2 Down", { exact: true }).isVisible()); await shot("count", true); set(`id=${loc[0].id}&s=3`); set(`id=${loc[1].id}&s=3`);
});
await step("highlights and server names", async () => {
  await p.setViewportSize({ width: 1745, height: 870 }); await p.goto(`${app}/dashboard1.html`); await p.locator('section[aria-label="Internet Circuits"] button').first().waitFor(); await p.waitForTimeout(800);
  const gaps = await p.evaluate(() => ["Locations", "Internet Circuits"].map((n) => { const rows = [...document.querySelectorAll(`section[aria-label="${n}"] .border-t`)].map((e) => e.getBoundingClientRect()); const col = rows.filter((r) => Math.abs(r.left - rows[0].left) < 2); return Math.max(...col.slice(1).map((r, i) => r.top - col[i].bottom), Math.max(...col.map((r) => r.height)) - 52); }));
  ok("rows packed together", gaps.every((g) => g <= 1)); await shot("packed"); await p.setViewportSize({ width: 1366, height: 900 });
  const d = p.getByRole("dialog"), lit = (n) => p.locator(`section[aria-label="${n}"]`).getAttribute("data-lit"), nav = () => p.goto(`${app}/admin#admin-d1-sections`), board = async () => { await p.waitForTimeout(1300); await p.goto(`${app}/dashboard1.html`); await p.locator('section[aria-label="UPS"]').waitFor(); };
  const flip = async (n, ...states) => { await nav(); await B(`Edit ${n}`).click(); for (const s of states) await d.locator("label").filter({ has: p.getByRole("switch", { name: s }) }).click(); await shot("highlight-form"); await B("Save").click(); await d.waitFor({ state: "detached" }); };
  await board(); ok("each state lights its tile", (await lit("Access Points")) === "down" && (await lit("UPS")) === "warn" && (await lit("SCADA")) === "unusual" && (await lit("Domain Controllers")) === null); ok("no readings under the SCADA squares", !(await p.locator('section[aria-label="SCADA"]').getByText("PLC 03").count())); await shot("highlights", true);
  await flip("UPS", "Warning"); await flip("SCADA", "Unusual"); await flip("Access Points", "Down"); await board(); ok("warning off leaves paused", (await lit("UPS")) === "pause"); ok("unusual off", (await lit("SCADA")) === null); ok("down off", (await lit("Access Points")) !== "down");
  await flip("UPS", "Paused", "Warning"); await board(); ok("back on", (await lit("UPS")) === "warn"); await flip("SCADA", "Unusual"); await flip("Access Points", "Down"); await flip("UPS", "Paused");
  for (const [tab, name, state, key] of [["circuits", "Internet Circuits", "Warning", "warn"], ["links", "Microwave Links", "Down", "down"]]) {
    const turn = async () => { await p.goto(`${app}/admin#admin-d1-${tab}`); await p.getByRole("heading", { name, exact: true }).first().waitFor(); await p.locator("label").filter({ has: p.getByRole("switch", { name: state }) }).click(); await board(); };
    await board(); ok(`${name} is lit`, (await lit(name)) === key); await turn(); ok(`${name}: ${state} off on its own page`, (await lit(name)) !== key);
    await nav(); await B(`Edit ${name}`).click(); ok(`${name}: Sections agrees`, !(await d.getByRole("switch", { name: state }).isChecked())); await B("Cancel").click(); await turn(); ok(`${name}: back on`, (await lit(name)) === key);
    await p.goto(`${app}/admin#admin-d1-${tab}`); await p.getByRole("switch", { name: state }).waitFor(); await shot(`highlight-${tab}`);
  }
  await nav(); await B("Edit Domain Controllers").click(); const box = d.getByRole("textbox", { name: /^Name of/ }).first(), was = await box.inputValue(); await box.fill("Main server"); await shot("servers-form"); await B("Save").click(); await d.waitFor({ state: "detached" }); await board();
  ok("server renamed on all its sensors", (await p.locator('section[aria-label="Domain Controllers"]').getByText("Main server").isVisible()) && !(await p.getByText(was).count()));
});
await step("maps, sizes and no location", async () => {
  const d = p.getByRole("dialog"), panel = (n) => p.locator(`section[aria-label="${n}"]`), box = (l) => l.first().boundingBox(), near = (a, b, by = 1.5) => Math.abs(a - b) <= by;
  /* a small dashboard, like one with a handful of sensors */
  await p.goto(`${app}/admin`); await B("Add dashboard").click(); await p.locator("#n-title").fill("Small"); await p.locator("#n-page").fill("small"); await d.getByRole("button", { name: "Add dashboard" }).click(); await p.waitForTimeout(1300);
  await p.locator(".nav-dash").filter({ hasText: "Small" }).getByRole("button").first().click(); const open = p.locator(".nav-dash").filter({ hasText: "Small" }).getByRole("button", { name: "Sections", exact: true }); if (!(await open.count())) await p.locator(".nav-dash").filter({ hasText: "Small" }).getByRole("button").first().click(); await open.click();
  await B("Add section").click(); await d.locator("#sec-name").fill("Pumps"); await d.getByRole("button", { name: /Show sensors as/ }).click(); await p.getByRole("option", { name: "List with readings" }).click(); await d.getByRole("button", { name: "Add section" }).click(); await d.waitFor({ state: "detached" });
  await B("Add sensor to Pumps").click(); await d.locator("#s-id").fill("20005"); await d.locator("#s-name").fill("Pump A"); ok("location starts blank", (await d.getByRole("button", { name: /Location/ }).last().innerText()).includes("No location")); await d.getByRole("button", { name: "Add sensor" }).click(); await d.waitFor({ state: "detached" });
  await B("Add sensor to Locations").click(); await d.locator("#s-id").fill("20006"); await d.locator("#s-name").fill("Spare"); await d.getByRole("button", { name: "Add sensor" }).click(); await d.waitFor({ state: "detached" });
  await B("Add sensor to Internet Circuits").click(); await d.locator("#s-id").fill("20007"); await d.locator("#s-name").fill("Ping"); await d.locator("#s-isp").fill("Cable Co"); await d.getByRole("button", { name: "Add sensor" }).click(); await d.waitFor({ state: "detached" }); await p.waitForTimeout(1300);
  for (const [w, h] of [[1745, 870], [1920, 1080], [1366, 768]]) {
    await p.setViewportSize({ width: w, height: h }); const size = [];
    for (const page of ["dashboard1", "small"]) { await p.goto(`${app}/${page}.html`); await panel("This Dashboard’s Sensors").waitFor(); await p.waitForTimeout(600); size.push(await box(panel("Current problems")), await box(panel("This Dashboard’s Sensors"))); await shot(`size-${page}-${w}`); }
    ok(`same tile sizes at ${w}x${h}`, near(size[0].width, size[2].width) && near(size[0].height, size[2].height) && near(size[1].width, size[3].width) && near(size[1].height, size[3].height)); if (w > 1600) ok(`small one fits ${w}x${h}`, await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight));
  }
  ok("blank location on the board", (await panel("Pumps").getByText("Pump A").isVisible()) && (await panel("Locations").getByText("No Location").isVisible()) && (await panel("Internet Circuits").getByText("Cable Co").isVisible()));
  ok("clock has seconds", /^\d\d:\d\d:\d\d/.test(await p.locator("header time").innerText()));
  await p.setViewportSize({ width: 1745, height: 870 }); await p.goto(`${app}/dashboard1.html`); const map = panel("Microwave Links"), svg = map.locator("svg.map"), g = svg.locator("> g"), home = map.getByRole("button", { name: "Reset the view" }); await svg.waitFor(); const at0 = await g.getAttribute("transform"), b0 = await svg.boundingBox();
  await p.mouse.move(b0.x + b0.width / 2, b0.y + b0.height / 2); await p.mouse.wheel(0, -300); await p.waitForTimeout(150); const at1 = await g.getAttribute("transform"); ok("wheel zooms in", Number(at1.match(/scale\(([\d.]+)/)[1]) > 1.2 && (await p.evaluate(() => scrollY)) === 0);
  await p.mouse.down(); await p.mouse.move(b0.x + b0.width / 2 + 60, b0.y + b0.height / 2 + 20, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(100); ok("drag pans, opens nothing", (await g.getAttribute("transform")) !== at1 && !(await d.count())); await shot("zoomed");
  await home.click(); ok("home resets", (await g.getAttribute("transform")) === at0 && (await home.isDisabled())); await map.getByRole("button", { name: "Zoom in" }).click(); await map.getByRole("button", { name: "Zoom out" }).click(); ok("zoom buttons", (await g.getAttribute("transform")) === at0);
  await svg.locator("g.node").first().click(); ok("a click still opens the link", await d.waitFor().then(() => true, () => false)); await p.keyboard.press("Escape");
  await p.setViewportSize({ width: 1366, height: 900 });
  for (const [tab, name, title] of [["links", "Store 2", "Microwave Links"], ["map", "Edge A", "Network Map"]]) {
    await p.goto(`${app}/admin#admin-d1-${tab}`); const node = p.getByRole("button", { name: `Move ${name}`, exact: true }), dot = node.locator("circle").last(); await node.waitFor(); await node.scrollIntoViewIfNeeded(); ok(`${title}: automatic at first`, await B("Arrange automatically").isDisabled());
    const from = [await dot.getAttribute("cx"), await dot.getAttribute("cy")].join(), c = await dot.boundingBox(); await p.mouse.move(c.x + 5, c.y + 5); await p.mouse.down(); await p.mouse.move(c.x + 60, c.y + 50, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(1300);
    const to = [await dot.getAttribute("cx"), await dot.getAttribute("cy")].join(); ok(`${title}: point moved`, to !== from); await node.focus(); await p.keyboard.press("ArrowRight"); await p.waitForTimeout(1300); const key = [await dot.getAttribute("cx"), await dot.getAttribute("cy")].join(); ok(`${title}: arrow keys move it`, key !== to); await shot(`move-${tab}`);
    await p.goto(`${app}/dashboard1.html`); await panel(title).locator("svg.map").waitFor(); ok(`${title}: same place on the dashboard`, (await panel(title).locator("svg.map circle").evaluateAll((l) => l.map((x) => `${x.getAttribute("cx")},${x.getAttribute("cy")}`))).includes(key));
    if (tab === "map") { await p.goto(`${app}/admin#admin-d1-map`); await B(/^Edit .*Edge A$/).first().click(); await d.locator("#net-n1").fill("Edge Z"); await B("Save").click(); await p.waitForTimeout(1300); const z = p.getByRole("button", { name: "Move Edge Z" }).locator("circle").last(); ok("a renamed point stays put", [await z.getAttribute("cx"), await z.getAttribute("cy")].join() === key); }
    else { await p.goto(`${app}/admin#admin-d1-${tab}`); await B("Arrange automatically").click(); await p.waitForTimeout(1300); ok("back to automatic", [await dot.getAttribute("cx"), await dot.getAttribute("cy")].join() === from); }
  }
  await p.goto(`${app}/admin`); await p.getByRole("button", { name: /Remove.*Small|Delete.*Small/ }).first().click(); await p.getByRole("alertdialog").getByRole("button").last().click(); await p.waitForTimeout(1300);
});
await step("zoom and tile size in the admin", async () => {
  const near = (a, b, by = 3) => Math.abs(a - b) <= by, tile = async (name) => { await p.goto(`${app}/dashboard1.html`); const l = p.locator(`section[aria-label="${name}"]`); await l.waitFor(); await p.waitForTimeout(600); return l.boundingBox(); };
  await p.setViewportSize({ width: 1905, height: 1000 });
  for (const [tab, name, point] of [["links", "Microwave Links", "Store 1"], ["map", "Network Map", "Edge B"]]) {
    const was = await tile(name); await p.goto(`${app}/admin#admin-d1-${tab}`); const box = p.locator(".maptile"), svg = box.locator("svg.map"), g = svg.locator("> g"), node = p.getByRole("button", { name: `Move ${point}`, exact: true }), dot = node.locator("circle").last(), grip = B("Resize the tile"); await grip.waitFor(); await p.waitForTimeout(500);
    const b0 = await box.boundingBox(); ok(`${name}: drawn in the tile's shape`, near(b0.width / b0.height, was.width / was.height, 0.15)); /* sizes snap to 48 columns */ await shot(`editor-${tab}`);
    const c0 = await dot.boundingBox(); await p.mouse.move(c0.x + c0.width / 2, c0.y + c0.height / 2); await p.mouse.wheel(0, -300); await p.waitForTimeout(200); ok(`${name}: wheel zooms in`, Number((await g.getAttribute("transform")).match(/scale\(([\d.]+)/)[1]) > 1.2);
    const c = await dot.boundingBox(), x = c.x + c.width / 2, y = c.y + c.height / 2; await p.mouse.down(); await p.mouse.move(x - 40, y + 25, { steps: 6 }); await p.waitForTimeout(100); const e = await dot.boundingBox(); ok(`${name}: a point follows the pointer while zoomed`, near(e.x + e.width / 2, x - 40, 4) && near(e.y + e.height / 2, y + 25, 4)); await p.mouse.up(); await p.waitForTimeout(1300); await shot(`editor-zoom-${tab}`);
    const t1 = await g.getAttribute("transform"), s = await svg.boundingBox(); await p.mouse.move(s.x + s.width - 12, s.y + 8); await p.mouse.down(); await p.mouse.move(s.x + s.width - 52, s.y + 28, { steps: 5 }); await p.mouse.up(); ok(`${name}: background pans`, (await g.getAttribute("transform")) !== t1); await box.getByRole("button", { name: "Reset the view" }).click(); await box.getByRole("button", { name: "Zoom in" }).click(); await box.getByRole("button", { name: "Zoom out" }).click(); ok(`${name}: buttons`, (await g.getAttribute("transform")).endsWith("scale(1)"));
    await B("Arrange automatically").click(); await p.waitForTimeout(1300);
    const r = await grip.boundingBox(); await p.mouse.move(r.x + 15, r.y + 15); await p.mouse.down(); await p.mouse.move(r.x - 85, r.y + 95, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(1500); await shot(`editor-size-${tab}`);
    const now = await tile(name); ok(`${name}: narrower and taller on the dashboard`, now.width < was.width - 30 && now.height > was.height + 30); await shot(`editor-board-${tab}`);
    await p.goto(`${app}/admin#admin-d1-${tab}`); await grip.waitFor(); await p.waitForTimeout(500); await grip.focus(); await p.keyboard.press("ArrowUp"); await p.waitForTimeout(1300); ok(`${name}: arrow keys resize`, near((await tile(name)).height, now.height - 8, 1));
    await p.goto(`${app}/admin#admin-d1-${tab}`); await grip.waitFor(); await p.waitForTimeout(500); await grip.focus(); await p.keyboard.press("ArrowRight"); await p.waitForTimeout(1300); await B("Undo resize").click(); await p.waitForTimeout(1300); ok(`${name}: undo`, near((await tile(name)).width, now.width, 1));
    await p.goto(`${app}/admin#admin-d1-layout`); await B("Arrange automatically").click(); await p.waitForTimeout(1500);
  }
  await p.setViewportSize({ width: 1366, height: 900 });
});
await step("tile layout", async () => {
  const panel = (n) => p.locator(`section[aria-label="${n}"]`), tile = (n) => p.locator(".tile").filter({ has: p.getByRole("button", { name: `Move ${n}`, exact: true }) }), box = (l) => l.boundingBox(), near = (a, b, by = 3) => Math.abs(a - b) <= by;
  const open = async () => { await p.goto(`${app}/admin#admin-d1-layout`); await tile("Internet Circuits").waitFor(); await p.waitForTimeout(400); };
  const drag = async (x, y, x2, y2) => { await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x2, y2, { steps: 10 }); await p.mouse.up(); await p.waitForTimeout(1500); };
  const apart = () => p.evaluate(() => { const l = [...document.querySelectorAll(".tile")].map((e) => e.getBoundingClientRect()); return l.every((a, i) => l.every((b, k) => i === k || a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1)); });
  await p.setViewportSize({ width: 1905, height: 1300 }); await p.goto(`${app}/dashboard1.html`); await panel("Internet Circuits").waitFor(); await p.waitForTimeout(500); const was = await box(panel("Internet Circuits")), sum = await p.evaluate(() => document.querySelectorAll("section.panel").length);
  await open(); ok("every tile is in the preview", (await p.locator(".tile").count()) === sum); ok("starts out automatic", await B("Arrange automatically").isDisabled()); await shot("layout-start");
  let c = await box(tile("Internet Circuits")), q = await box(tile("Current Problems"));
  await drag(c.x + c.width - 3, c.y + c.height / 2, c.x + q.width - 3, c.y + c.height / 2); c = await box(tile("Internet Circuits")); ok("edge resizes", near(c.width, q.width, 12));
  await drag(c.x + 30, c.y + 12, q.x + 30, q.y + q.height + 24); c = await box(tile("Internet Circuits")); q = await box(tile("Current Problems")); ok("moved below the problems tile", near(c.x, q.x) && c.y >= q.y + q.height && c.y < q.y + q.height + 15); ok("no tiles overlap", await apart()); await shot("layout-moved");
  await p.goto(`${app}/dashboard1.html`); await tileBoard(); const now = await box(panel("Internet Circuits")), prob = await box(panel("Current problems")); ok("same place on the dashboard", near(now.x, prob.x) && near(now.y, prob.y + prob.height + 8) && now.width < was.width); await shot("layout-board", true);
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(300); ok("stacked on a phone", await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && new Set([...document.querySelectorAll(".tile")].map((e) => Math.round(e.getBoundingClientRect().width))).size === 1)); await p.setViewportSize({ width: 1905, height: 1300 });
  await open(); const m = p.getByRole("button", { name: "Move SCADA", exact: true }), a = await box(m); await m.focus(); await p.keyboard.press("Shift+ArrowDown"); await p.keyboard.press("Shift+ArrowDown"); await p.waitForTimeout(1300); const z = await box(m); ok("keyboard resizes and keeps focus", z.height > a.height + 5 && (await m.evaluate((e) => e === document.activeElement)));
  await B("Undo").click(); await B("Undo").click(); await p.waitForTimeout(1300); ok("undo", near((await box(m)).height, a.height, 1)); await B("Trim empty space").click(); await p.waitForTimeout(1300);
  ok("trimmed tiles still show everything", await p.evaluate(() => [...document.querySelectorAll('.tile:not([data-key=problems]) .body')].every((e) => e.scrollHeight <= e.clientHeight + 1))); ok("still no overlap", await apart()); await shot("layout-trimmed");
  await p.goto(`${app}/dashboard1.html`); await tileBoard(); ok("a click opens the sensor", await panel("Internet Circuits").getByRole("button").first().click().then(() => p.getByRole("dialog").waitFor()).then(() => true, () => false)); await p.keyboard.press("Escape");
  const st = await p.evaluate(async () => (await (await fetch("/api/admin/state")).json()).dashboards[0]); ok("arrangement is stored", st.tiles?.wan?.length === 4); globalThis.kept = JSON.stringify(st.tiles);
  async function tileBoard() { await p.locator(".tile").first().waitFor(); await p.waitForTimeout(600); }
});
await step("export and import", async () => {
  await p.goto(`${app}/admin#admin-transfer`); await seen("Export 2 dashboards"); await shot("transfer");
  const down = async (button) => { const [f] = await Promise.all([p.waitForEvent("download"), B(button).click()]); return [f.suggestedFilename(), readFileSync(await f.path(), "utf8")]; };
  const [name, all] = await down("Export 2 dashboards"); ok("file name", /^prtg-dashboards-all-\d{4}-\d\d-\d\d\.json$/.test(name)); ok("both dashboards in the file", JSON.parse(all).dashboards.length === 2);
  ok("no secrets in the file", !/demo-key|127\.0\.0\.1|PRIVATE|CERTIFICATE|\$2a\$|"(key|password|host|prtg|certs)":\s*"(?!switch|router|firewall)[^"]{20}/.test(all));
  await p.locator('section[aria-labelledby="export"] label').nth(1).click(); const [one] = await down("Export 1 dashboard"); ok("own section in the file", JSON.parse(all).dashboards[0].sections.some((s) => s.label === "Door Access")); ok("arrangement in the file", JSON.stringify(JSON.parse(all).dashboards[0].tiles) === globalThis.kept); ok("one dashboard", one.startsWith("prtg-dashboards-dashboard1-"));
  const pick = (text) => p.locator("#import-file").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await pick("{oops"); ok("damaged file", await seen("damaged")); await pick('{"port":443,"dashboards":[]}'); ok("other file", await seen("isn’t a dashboard export from this app"));
  const f = JSON.parse(all); f.dashboards[0].refresh = "7"; await pick(JSON.stringify(f)); await B("Import").click(); ok("bad settings refused whole", await seen(/Nothing was imported\. The refresh/));
  f.dashboards[0].refresh = "60"; f.dashboards[0].title = "Restored"; f.dashboards[1].title = "Second copy"; await pick(JSON.stringify(f)); ok("taken page name gets a free one", await seen("opens at /dashboard2.html")); await shot("import");
  await B("Import").click(); ok("imported", await seen("2 dashboards imported")); await p.goto(`${app}/dashboard2.html`); ok("new one opens", await seen("Restored")); ok("arrangement imported", (await p.locator(".tile").count()) > 5); await p.goto(`${app}/dashboard1.html`); ok("old one untouched", !(await p.getByText("Restored").count()));
  await p.goto(`${app}/admin#admin-transfer`); f.dashboards.length = 1; f.dashboards[0].title = "Replaced"; await pick(JSON.stringify(f)); await p.getByRole("button", { name: /What to do with Replaced/ }).click(); await p.getByRole("option", { name: /^Replace .*dashboard2\.html/ }).click(); ok("warns before replacing", await seen("Restored will lose its current")); await shot("replace");
  await B("Import and replace 1").click(); ok("replaced", await seen("Replaced imported")); await p.goto(`${app}/dashboard2.html`); ok("same address, new content", await seen("Replaced"));
});
await step("back to automatic", async () => {
  await p.goto(`${app}/admin#admin-d1-layout`); await B("Arrange automatically").click(); await p.waitForTimeout(1500); await p.goto(`${app}/dashboard1.html`); ok("automatic again", await p.locator(".board").waitFor().then(() => true, () => false)); await p.setViewportSize({ width: 1366, height: 900 });
});
await step("a link has two radios", async () => {
  const d = p.getByRole("dialog"), row = (id) => p.locator("main li").filter({ hasText: `${id}` }), sections = async () => { await d.getByRole("button", { name: /Section/ }).first().click(); const l = await p.getByRole("option").allInnerTexts(); await p.keyboard.press("Escape"); await p.waitForFunction(() => !document.querySelector("[role=listbox]")); return l; };
  const sensors = async () => { await p.goto(`${app}/admin#admin-d1-sensors`); await p.getByPlaceholder("Name, place or ID").fill("50009"); };
  await sensors(); await B("Add sensor").click(); ok("no third sensor on a link", !(await sections()).includes("Microwave Links")); await B("Cancel").click();
  await row(50009).getByRole("button", { name: /^Remove/ }).click(); await B("Add sensor").click(); ok("a link with a radio missing can get one", (await sections()).includes("Microwave Links"));
  await d.locator("#s-id").fill("50009"); await d.getByRole("button", { name: /Section/ }).first().click(); await p.getByRole("option", { name: "Microwave Links" }).click(); await p.waitForFunction(() => !document.querySelector("[role=listbox]"));
  await d.getByRole("button", { name: /Link/ }).last().click(); const l = await p.getByRole("option").allInnerTexts(); ok("only that link is offered", l.length === 1); await p.getByRole("option").first().click(); ok("named after its site", (await d.locator("#s-name").inputValue()) === "Renamed place") /* an earlier step renamed it */; await shot("radio-form");
  await d.getByRole("button", { name: "Add sensor" }).click(); await d.waitFor({ state: "detached" }); await p.waitForTimeout(1300);
  ok("it is the missing end", (await p.evaluate(async () => (await (await fetch("/api/admin/state")).json()).dashboards[0].items.find((i) => i.section === "mw" && i.id === 50009)))?.end === "B");
});
await step("add from device", async () => {
  const d = p.getByRole("dialog"), row = (n) => d.locator("li").filter({ hasText: n }), pick = async (label, option) => { await d.getByRole("button", { name: label }).last().click(); await p.getByRole("option", { name: option, exact: true }).click(); await p.waitForFunction(() => !document.querySelector("[role=listbox]")); };
  const saved = async () => (await p.evaluate(async () => (await (await fetch("/api/admin/state")).json()).dashboards[0].items)).filter((i) => i.id >= 20100 && i.id < 20110);
  await p.goto(`${app}/admin#admin-d1-sensors`); await B("Add from device").click(); await d.locator("#dev-id").fill("999999"); ok("unknown device", await seen("PRTG has no sensors on a device with this ID."));
  await d.locator("#dev-id").fill("20100"); ok("a sensor's ID names its device", await seen("Its device, Other device, has the ID 2010."));
  await d.locator("#dev-id").fill("2010"); ok("device found", await seen("In PRTG: Other device, 10 sensors.")); ok("nothing ticked at first", await d.getByRole("button", { name: "Add sensor" }).isDisabled());
  await pick(/Section/, "Locations"); ok("server name starts as the device's name", (await d.locator("#dev-server").inputValue()) === "Other device"); await d.locator("#dev-server").fill("Depot server");
  await row("Ping 20100").locator("label").click(); await row("Ping 20101").locator("label").click(); await pick(/Location$/, "New location…"); ok("a new location needs a name", await d.getByRole("button", { name: "Add 2 sensors" }).isDisabled()); await d.locator("#dev-place").fill("Depot"); ok("a location keeps the server name", (await d.locator("#dev-server").inputValue()) === "Depot server");
  await p.waitForTimeout(300); await shot("device"); await d.getByRole("button", { name: "Add 2 sensors" }).click(); ok("both added", await seen("2 sensors added")); await p.waitForTimeout(1300);
  const l = await saved(); ok("saved with place and type", l.length === 2 && l.every((i) => i.place === "Depot" && i.server === "Depot server" && i.section === "device" && i.type === "ping" && i.label === `Ping ${i.id}`));
  await B("Add from device").click(); await d.locator("#dev-id").fill("2010"); await pick(/Section/, "Locations"); ok("the server keeps its name next time", (await d.locator("#dev-server").inputValue()) === "Depot server"); ok("added ones can't be added twice", (await d.getByText("already in this section").count()) === 2);
  await d.locator("label").filter({ hasText: "All sensors" }).click(); ok("all takes the rest", await d.getByRole("button", { name: "Add 8 sensors" }).isEnabled()); await B("Cancel").click(); ok("cancel adds nothing", (await saved()).length === 2);
  ok("device IDs stay off the dashboard", await p.evaluate(async () => !JSON.stringify((await (await fetch("/api/board?page=dashboard1")).json()).readings).includes('"parent"')));
  await p.goto(`${app}/dashboard1.html`); ok("grouped by server and location", await seen("Depot server, Depot")); await p.goto(`${app}/admin#admin-d1-places`); await B("Rename").first().waitFor(); ok("a location with a server stays one", !(await B("Make Depot a server").count()));
  await B("Make Annex a server").click(); await p.waitForTimeout(1300); const x = (await p.evaluate(async () => (await (await fetch("/api/admin/state")).json()).dashboards[0].items)).filter((i) => i.server === "Annex"); ok("a location becomes a server", x.length > 0 && x.every((i) => i.place === "") && !(await B("Remove Annex").count())); await shot("places");
});
await step("second admin", async () => {
  await p.goto(`${app}/admin#admin-d1-title`); await p.locator("#d-title").waitFor();
  const q = await ctx.newPage(); await q.goto(`${app}/admin#admin-d1-title`); await q.locator("#d-title").fill("Changed elsewhere"); await q.getByRole("button", { name: "Save" }).click(); await q.waitForTimeout(1000); await q.close();
  await p.locator("#d-title").fill("Mine"); await B("Save").click(); ok("conflict caught", await seen(/Someone else changed the dashboards/));
});
await step("web access", async () => {
  await p.goto(`${app}/admin#admin-https`); ok("certificate shown", await seen("Self-signed, made by this app")); await shot("https", true);
  await p.locator("#cert-file").setInputFiles(`${shots}/own.pfx`); await p.locator("#cert-pw").fill("no"); await B("Check and install").click(); ok("wrong password", await seen("The password doesn’t open this file."));
  await p.locator("#cert-pw").fill("pw"); await B("Check and install").click(); ok("installed", await seen("Your certificate")); ok("expiry warning", await seen(/expires in \d+ days/)); await B("Go back to self-signed").click(); ok("back", await seen("Self-signed, made by this app"));
  const [dl] = await Promise.all([p.waitForEvent("download"), B("Download root certificate").click()]); ok("root certificate", readFileSync(await dl.path(), "utf8").includes("BEGIN CERTIFICATE"));
  await p.locator("#pw-cur").fill("a good long one"); await p.locator("#pw-new").fill("a newer long one"); await p.locator("#pw-again").fill("a newer long one"); await B("Change password").click(); ok("password changed", await seen("Password changed"));
  await p.locator("#p-https").fill(process.env.PORT2); await B("Change port").click(); await p.waitForURL(`https://localhost:${process.env.PORT2}/**`); ok("moved port, still signed in", await p.getByRole("heading", { name: "Web Access" }).waitFor().then(() => true, () => false));
  await B("Sign Out").click(); ok("signed out", await seen("Admin sign in")); await p.locator("#pw").fill("a good long one"); await B("Sign in").click(); ok("old password refused", await seen("That password isn’t right."));
});
ok("no page errors: " + errors.slice(0, 3).join(" | "), !errors.length);
await b.close(); process.exit(failed ? 1 : 0);
