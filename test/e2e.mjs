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
const step = async (n, f) => { try { await f(); } catch (e) { failed++; console.log("FAIL", n, String(e.message).split("\n").slice(0, 3).join(" ")); await shot("fail-" + n); } };

await step("setup", async () => {
  await p.goto(`${app}/dashboard1.html`); ok("not set up yet", await seen("Waiting for PRTG"));
  await p.goto(`${app}/admin`); await p.locator("#pw").fill("a good long one"); await p.locator("#pw2").fill("different one"); await B("Create password").click(); ok("mismatch caught", await seen("aren’t the same"));
  await p.locator("#pw").fill("a good long one"); await p.locator("#pw2").fill("a good long one"); await shot("setup"); await B("Create password").click();
  await p.getByRole("heading", { name: "All Dashboards" }).waitFor();
});
await step("prtg", async () => {
  await B("PRTG Server").click(); await p.locator("#host").fill("127.0.0.1"); await p.locator("#port").fill(prtg); await p.locator("#apikey").fill("wrong");
  await B("Test connection").click(); ok("asks about the certificate", await seen("Trust the PRTG server’s certificate?")); await shot("trust"); await B("Trust it").click(); ok("wrong key refused", await seen("PRTG refused the API key."));
  await p.locator("#apikey").fill("demo-key"); await B("Save").click(); ok("saved", await seen(/Connected\. PRTG 26\.4/)); ok("key field emptied", (await p.locator("#apikey").inputValue()) === ""); await shot("prtg");
  await p.reload(); ok("connected line", await seen(/reading 1,2\d\d sensors/));
});
await step("board", async () => {
  await p.goto(`${app}/dashboard1.html`); ok("two down", await seen("2 sensors down")); ok("title", (await p.title()) === "Network Dashboard"); ok("no admin link", !(await p.getByRole("link", { name: /admin/i }).count()));
  ok("no banner for old problems", !(await p.getByRole("alert").count())); ok("times", await p.getByText("14 min", { exact: true }).first().isVisible());
  await p.waitForTimeout(2500); ok("charts", (await p.locator('section[aria-label="Internet circuits"] path.recharts-area-area').count()) >= 3); await shot("board", true);
  await p.setViewportSize({ width: 1920, height: 1080 }); await p.waitForTimeout(600); await shot("board-1920"); ok("fits 1080p", await p.evaluate(() => document.documentElement.scrollHeight <= 1080 && document.documentElement.scrollWidth <= 1920));
  await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(400); ok("phone fits", await p.evaluate(() => document.documentElement.scrollWidth <= 390)); await shot("board-phone"); await p.setViewportSize({ width: 1366, height: 900 });
  await p.locator('section[aria-label="UPS"] button').first().click(); ok("details", await seen("Battery Charge")); await p.waitForTimeout(1500); await shot("detail");
  const [tab] = await Promise.all([ctx.waitForEvent("page"), B("Open in PRTG").click()]); await tab.waitForLoadState(); ok("opens PRTG", tab.url().includes("/sensor.htm?id=")); await tab.close(); await p.keyboard.press("Escape"); await p.waitForTimeout(500);
});
await step("alerts", async () => {
  await p.waitForTimeout(9000); set("id=50004&s=5"); await B("Refresh now").click(); ok("banner", await seen("Warehouse Firewall is down")); ok("three down", await seen("3 sensors down")); await shot("banner");
  await p.waitForTimeout(10500); set("id=50004&s=3"); await B("Refresh now").click(); ok("recovery shown", await seen("Warehouse Firewall is back up")); await B("Dismiss").click(); ok("dismissed", !(await p.getByRole("alert").count()));
  await p.waitForTimeout(10500); set("broken=1"); await B("Refresh now").click(); ok("stale notice", await seen(/These readings are from \d\d:\d\d/)); ok("readings stay", await p.getByText("2 sensors down").isVisible()); await shot("stale"); set("broken=0");
});
await step("admin", async () => {
  await p.goto(`${app}/admin#admin-d1-sensors`); await B("Add sensor").click(); const d = p.getByRole("dialog");
  await d.getByLabel("Sensor ID").fill("77"); ok("unknown ID", await seen("PRTG has no sensor with this ID.")); await d.getByLabel("Sensor ID").fill("20005"); ok("known ID", await seen("In PRTG: Ping 20005, Other device."));
  await p.locator("#s-name").fill("Annex switch"); await d.getByRole("button", { name: / Location$/ }).click(); await p.getByRole("option", { name: "New location…" }).click(); await p.locator("#s-place").fill("Annex"); await shot("add"); await d.getByRole("button", { name: "Add sensor" }).click();
  await p.waitForTimeout(1500); await p.goto(`${app}/dashboard1.html`); ok("sensor on the board", await p.getByRole("heading", { name: "Annex" }).isVisible());
  await p.goto(`${app}/admin`); await B("Add dashboard").click(); await p.locator("#n-title").fill("Second"); await p.locator("#n-page").fill("second"); await p.getByRole("dialog").getByRole("button", { name: "Add dashboard" }).click(); await p.waitForTimeout(1200);
  await p.goto(`${app}/second.html`); ok("new dashboard", await seen("Nothing on this dashboard yet")); const r = await p.goto(`${app}/nope.html`); ok("404", r.status() === 404 && (await seen("Page not found")));
  await p.goto(`${app}/`); ok("bare address opens the first", await seen("Network Dashboard"));
  await p.goto(`${app}/admin#admin-d1-tiles`); await p.locator("label").filter({ has: p.getByRole("switch", { name: "This dashboard’s sensors" }) }).click(); await p.waitForTimeout(1200); await p.goto(`${app}/dashboard1.html`); ok("summary tile", await seen("This dashboard’s sensors"));
  await p.goto(`${app}/admin#admin-d1-alerts`); await p.locator("label").filter({ has: p.getByRole("switch", { name: "Play a sound" }) }).click(); await p.waitForTimeout(1200); await p.addInitScript(() => { Object.defineProperty(AudioContext.prototype, "state", { get() { return this.woken ? "running" : "suspended"; } }); AudioContext.prototype.resume = async function () { this.woken = true; this.dispatchEvent(new Event("statechange")); }; }); /* the test browser never blocks sound itself */ await p.goto(`${app}/dashboard1.html`); await B("Allow sound").click(); await p.waitForTimeout(400); ok("sound allowed once", !(await B("Allow sound").count()));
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
