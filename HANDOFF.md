# PRTG Dashboards handoff

Written 2026-12-26 for version 0.0.24. [README.md](README.md) covers building and testing, and [CHANGELOG.md](CHANGELOG.md) covers every version. This file covers why things are the way they are, where the work stands and what is left.

**Goal:** live dashboards from a PRTG server's API, as one Windows program that installs on a computer other than the PRTG server. The dashboards are open to the network, and only the admin page needs a password.
**Repo:** `meowserkat/claude-projects`, folder `prtg-dashboards/`.

## Current status

- **0.0.24 is the current version** and is on `main` (commit `623e99a`).
- On Linux, all 174 browser checks and the Go tests pass on this copy. The installer checks (fresh install, upgrade, recovery, uninstall) pass in Wine on the 0.0.24 installer built from the private source.
- **Not confirmed:** 0.0.24 on a real Windows computer. Wine can't check Windows permissions, domain policy, the certificate store or security software.
- There is no GitHub Actions workflow and no GitHub release for this project. Installers are built with `build.sh` and are not in the repository.
- **The data here is made up.** `server/seed.json` holds invented sites and sensors. It fills the first dashboard of a new install only, so installing over an existing version keeps that computer's own settings.

## Architecture decisions

| Decision | Why, and what to keep in mind |
|---|---|
| One Go program with the React pages built in | Nothing else to install. `build.sh` builds the pages into `server/dist`, and Go embeds them. |
| Runs as a Windows service under `NT AUTHORITY\LocalService` | A domain policy that limits "Log on as a service" can block other accounts. The settings folder is open to this service's own identity, not to every LocalService program. |
| The server talks to PRTG, never the browser | The API key stays on the server, encrypted with Windows DPAPI. It is sent as a Bearer header, and goes in the web address only if you turn that on for an older PRTG version. |
| HTTPS only, with no HTTP redirect | The port is chosen at install and can be changed on the admin page. |
| Self-signed certificate lasts 47 days and renews 7 days early | It is signed by the app's own root certificate, which lasts 10 years. Trust the root once and renewals raise no warning. An uploaded certificate replaces it. |
| Several dashboards, one `/admin` page | Each dashboard has its own address, sensors, sections, alerts and layout. The dashboards have no link to `/admin`, on purpose. |
| Settings live in one JSON file in `ProgramData` | Each save replaces the file in one step and keeps the previous one. A revision number catches two people editing at once. |
| The server checks everything that is saved | A new dashboard field has to be added in `src/store.tsx`, `server/store.go` (struct and `checkDashboards`) and `src/transfer.ts`, or export and import drops it. |
| Export files hold dashboards only | No PRTG address, API key, password or certificate. |
| Sensor history is cached on the server | PRTG allows about five history requests a minute. |
| Maps arrange themselves so links don't cross | Results are kept in the browser because this can take seconds. Points the admin moves are saved per dashboard as `spots`. |
| Tiles arrange themselves until the admin changes one | After that the arrangement is saved as `tiles`, on 48 columns and steps of 8 pixels. Tile Layout and the two map pages edit the same setting. |
| BoardUI and Evil Charts, free versions only | Their code is copied into `src/components` and `src/registry`. |
| Every change gets the next 0.0.x number | Update `package.json`, `src/changelog.json` (the Versions page) and `CHANGELOG.md` together. |

## Where things are

| File | What it does |
|---|---|
| `src/Dashboard.tsx` | The dashboard and all its tiles |
| `src/Layout.tsx`, `src/tiles.ts` | Tile Layout page, and the rules for placing tiles |
| `src/MapEditor.tsx`, `src/RadioMap.tsx` | Map editing on the admin pages, and the map itself with zoom and pan |
| `src/mapLayout.ts`, `src/netLayout.ts` | Automatic layout of the microwave map and the network map |
| `src/Admin.tsx`, `src/Sections.tsx`, `src/NetworkMap.tsx`, `src/Transfer.tsx` | Admin pages |
| `src/store.tsx` | Data types, and what the pages share |
| `server/prtg.go`, `server/poll.go` | Reading PRTG |
| `server/api.go`, `server/store.go`, `server/cert.go` | API and sign-in, settings, certificates |
| `server/service_windows.go`, `installer/installer.nsi` | Windows service and installer |

## Next steps

1. Install 0.0.24 on a real Windows computer. Check tile layout, map zoom and tile size, and that the settings survive the upgrade.
2. Make a new PRTG API key for the app if it still uses the old page's key, then revoke the old key once that page is retired.
3. Correct the four entries whose sensor IDs PRTG could not find. They are on the Sensors page.
4. Merge locations that are listed twice under different spellings. On the Locations page, rename one to the exact name of the other, and the app joins them.
5. Decide whether this repository should stay public.
6. Decide whether each new version should be pushed here. The app is developed in a private copy with real names, so every push needs the made-up sample data and a check for private details first.
