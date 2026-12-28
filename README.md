# PRTG Dashboards

A Windows service that reads a PRTG server's API and shows it as live dashboards in the browser. It runs on its own computer, not on the PRTG server.

- Several dashboards from one PRTG server (`/dashboard1.html`, `/dashboard2.html`, ...), each with its own title, sensors, alerts and layout
- Tiles can be arranged and resized per dashboard, and sections, microwave links and network links are edited on the admin page
- Dashboards can be exported to a file and imported again
- One password-protected `/admin` page for everything; the dashboards themselves are open to the network
- The bare address shows a plain page with no links, so a dashboard only opens at its own address
- HTTPS only, on a port chosen at install, with a self-signed certificate that renews itself (47 days) or your own
- The PRTG API key is stored encrypted on the server and never reaches a browser

## Build

Needs Node, Go and NSIS (`makensis`). On Linux, or in Git Bash on Windows:

```sh
npm ci
./build.sh out     # writes out/PRTG-Dashboards-Setup-<version>.exe
```

## Test

```sh
(cd server && go test ./...)       # after a build, which creates the pages it embeds
SHOTS=/tmp/shots test/run.sh       # browser test against a simulated PRTG server
installer/test.sh out/PRTG-Dashboards-Setup-<version>.exe    # install, upgrade and uninstall in Wine
```

The first two also run in Git Bash on Windows, where the browser test needs Python and Chrome or Edge. `TestClaimFolder` needs administrator rights there. The Wine test is for Linux only.

## Layout

| Folder | What it holds |
| --- | --- |
| `src/` | Dashboards and admin page (React) |
| `server/` | The Windows service (Go), and `seed.json`, the made-up sensors the first dashboard starts with |
| `installer/` | NSIS installer |
| `test/` | Simulated PRTG server, browser test, and `logic.mjs` for the map and problems tile rules |

Every change raises the 0.0.x version in `package.json` and adds an entry to `src/changelog.json` and [CHANGELOG.md](CHANGELOG.md).
