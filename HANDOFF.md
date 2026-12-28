# PRTG Dashboards handoff

> Moved to `meowserkat/prtg-dashboards`. The project is now the repository root; any `prtg-dashboards/` paths and `claude-projects` references below are from before the move.

Updated 2026-12-27 for version 0.0.29. [README.md](README.md) covers building and testing, and [CHANGELOG.md](CHANGELOG.md) covers every version. This file covers why things are the way they are, where the work stands and what is left.

**Goal:** live dashboards from a PRTG server's API, as one Windows program that installs on a computer other than the PRTG server. The dashboards are open to the network, and only the admin page needs a password.
**Repo:** `meowserkat/prtg-dashboards` (public).

## Current status

- **0.0.29 is the current version.** Since 0.0.26, sensors can be added by PRTG device ID, and a sensor can have a server name as well as a location; see the changelog.
- 0.0.24 to 0.0.27 and 0.0.29 were installed on a real Windows computer with a live PRTG server, and work as expected.
- 0.0.29 was built and tested on Windows: all 197 browser checks pass, and every Go test except `TestClaimFolder`, which sets a folder's owner and was refused without administrator rights. It has not been run as administrator. `test/run.sh` runs on Windows as it is, but has not been run on Linux since it was changed for that.
- **Not confirmed:** the Wine installer checks since 0.0.25, a real change of IP address, building it on Linux after the build scripts changed, and installing on a computer in a domain with a "Log on as a service" policy.
- There is no GitHub Actions workflow and no GitHub release for this project. Installers are built with `build.sh` and are not in the repository.
- **This repository is the only source.** The earlier private copy with real names is retired. The repository is public, so keep real names, addresses and dashboard exports out of it, and check for them before every push. `out/` is git-ignored.
- **The data here is made up.** `server/seed.json` holds invented sites and sensors. It fills the first dashboard of a new install only, so installing over an existing version keeps that computer's own settings.

## Architecture decisions

| Decision | Why, and what to keep in mind |
|---|---|
| One Go program with the React pages built in | Nothing else to install. `build.sh` builds the pages into `server/dist`, and Go embeds them. |
| Runs as a Windows service under `NT AUTHORITY\LocalService` | A domain policy that limits "Log on as a service" can block other accounts. The settings folder is open to this service's own identity, not to every LocalService program. |
| The server talks to PRTG, never the browser | The API key stays on the server, encrypted with Windows DPAPI. It is sent as a Bearer header, and goes in the web address only if you turn that on for an older PRTG version. |
| The bare address shows a plain page | It names neither the app nor any dashboard, and the API refuses a request without a dashboard's name. Dashboards are still open to anyone who has or guesses the address, and `/admin` can still be found. |
| HTTPS only, with no HTTP redirect | The port is chosen at install and can be changed on the admin page. |
| Self-signed certificate lasts 47 days and renews 7 days early | It is signed by the app's own root certificate, which lasts 10 years. Trust the root once and renewals raise no warning. An uploaded certificate replaces it. The root only covers this computer's names and addresses, so after a change of its main IP address, running the installer makes a new root, which other computers have to trust again. |
| Several dashboards, one `/admin` page | Each dashboard has its own address, sensors, sections, alerts and layout. The dashboards have no link to `/admin`, on purpose. |
| Settings live in one JSON file in `ProgramData` | Each save replaces the file in one step and keeps the previous one. A revision number catches two people editing at once. |
| The server checks everything that is saved | A new dashboard field has to be added in `src/store.tsx`, `server/store.go` (struct and `checkDashboards`) and `src/transferFile.ts`, or export and import drops it. |
| A sensor's `place` is a location, and `server` is separate | In Domain Controllers and DNS Resolution the place is the server itself, so those have no `server`. Microwave links, the network map and internet circuits don't take one either, and the server refuses it. |
| PRTG device IDs go to the admin page only | The dashboards are open to everyone, so `Board` in `server/poll.go` leaves them out. |
| Export files hold dashboards only | No PRTG address, API key, password or certificate. |
| Sensor history is cached on the server | PRTG allows about five history requests a minute. |
| Maps arrange themselves so links don't cross | Results are kept in the browser because this can take seconds. Points the admin moves are saved per dashboard as `spots`. |
| Tiles arrange themselves until the admin changes one | After that the arrangement is saved as `tiles`, on 48 columns and steps of 8 pixels. Tile Layout and the two map pages edit the same setting. |
| BoardUI and Evil Charts, free versions only | Their code is copied into `src/components` and `src/registry`. |
| File names in `src` must differ by more than capitals | `Transfer.tsx` and `transfer.ts` could not be built on Windows. |
| The installer is 32-bit when built on Windows, 64-bit on Linux | NSIS for Windows has no 64-bit version of its own. The app inside is 64-bit either way. |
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

1. Give screens and bookmarks that use the bare address the dashboard's full address.
2. Make a new PRTG API key for the app if it still uses the old page's key, then revoke the old key once that page is retired.
3. Correct the four entries whose sensor IDs PRTG could not find. They are on the Sensors page.
4. Merge locations that are listed twice under different spellings. On the Locations page, rename one to the exact name of the other, and the app joins them.
5. Decide whether this repository should stay public.
6. Export all dashboards on the real computer (Admin > Export and Import) and keep the file somewhere private. A fresh install only has the made-up sample data.
