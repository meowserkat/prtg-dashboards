// Collects the license text of everything that ends up inside the program.
import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
const out = [], find = (dir) => existsSync(dir) ? readdirSync(dir).find((f) => /^(licen[sc]e|copying)/i.test(f)) : undefined;
for (const f of readdirSync("licenses")) out.push([f.replace(/-MIT\.txt$/, ""), readFileSync(`licenses/${f}`, "utf8")]);
const npm = execSync("npm ls --omit=dev --all --parseable --long", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim().split("\n").slice(1);
for (const l of new Set(npm)) { const [dir, name] = l.split(/:(?=(?:@[^:\\]+|[^:@\\]+)@)/), f = find(dir); out.push([name.split(":")[0], f ? readFileSync(`${dir}/${f}`, "utf8") : `License: ${JSON.parse(readFileSync(`${dir}/package.json`)).license}`]); }
const go = execSync(`go list -deps -f "{{with .Module}}{{if not .Main}}{{.Path}} {{.Version}}|{{.Dir}}{{end}}{{end}}" .`, { cwd: "server", env: { ...process.env, GOOS: "windows" } }).toString().trim().split("\n").filter(Boolean);
for (const l of new Set(go)) { const [name, dir] = l.split("|"); out.push([name, readFileSync(`${dir}/${find(dir)}`, "utf8")]); }
const root = execSync("go env GOROOT").toString().trim(); if (existsSync(`${root}/LICENSE`)) out.push(["Go", readFileSync(`${root}/LICENSE`, "utf8")]);
writeFileSync(process.argv[2], ("PRTG Dashboards includes the following open source software.\n\n" + out.map(([n, t]) => `${"=".repeat(70)}\n${n}\n${"=".repeat(70)}\n\n${t.trim()}\n`).join("\n")).replace(/\r?\n/g, "\r\n"));
console.log(`${out.length} licenses, ${out.filter(([, t]) => t.startsWith("License:")).map(([n, t]) => n + " " + t).join("; ") || "all with full text"}`);
