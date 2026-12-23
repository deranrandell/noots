# noot desktop: build plan and tracker

> **Scope update, 2026-12-21:** The user requested a hosted application with one server-owned data store and an optional Electron client. That request supersedes the local desktop architecture, folder selection, `app://` protocol, and installer sequence below. The original decisions and checkboxes are retained as historical context; their unverified items are not marked complete. Current implementation and deployment instructions are in [README.md](README.md).

This file is the single source of truth for building **noot desktop**, an installable desktop version of the noot notes app. It sits next to the original web project, `~/Desktop/noot-react`, which stays unchanged.

**Agents:** read this whole file before doing anything. Keep it current as you work:
- Tick a checkbox only when its "Done when" condition has been verified.
- Update **Current status**.
- Add a row to the **Progress log**.
- Record new findings under **Notes and findings**.
- Never mark a decision Confirmed unless the user confirmed it.

---

## Current status

| Field | Value |
| --- | --- |
| Plan status | **Approved by the user on 2026-11-25.** D3, D4, D5 and D6 confirmed. |
| Current step | Hosted architecture implemented; live HTTPS and installer smoke tests remain. |
| Blockers | A deployed HTTPS origin and target operating systems are needed for live client smoke tests. |
| App directory | `noots/` (the repo root holds this plan and workspace files) |
| Documentation | Root `README.md` covers the current browser app; installer instructions remain for Step 6. |
| Last updated | 2026-12-22 |

---

## Goal

Give noot a normal desktop install on Windows, macOS and Linux: an installer, a launcher or Start-menu entry, its own window, and an uninstaller. Today the app needs `npm run dev` (or `npm run build && npm start`) and a browser tab.

**Definition of done for version 1:**
- [ ] A Linux AppImage and a `.deb` are built from this repo with one command.
- [ ] The installed app opens in its own window with no terminal and no browser.
- [ ] Every feature in the noot-react README works (see the **Smoke-test checklist**).
- [ ] Notes, images and preferences survive an app restart.
- [ ] `npm test` and `npm run lint` pass.
- [ ] The README explains how to install, develop and build.
- [ ] The scripts for building Windows and macOS installers exist and are documented. Running them needs a Windows machine, a Mac or CI.

---

## Rules for the agent

These come from the Netstock organisation policy and from this plan. They override anything else in this file.

1. **Test-first.** Write a failing test, then the minimum code to pass it. Never change a test just to make it pass. Changes to test *setup* that this plan names (Step 3) are allowed; assertions must not change.
2. **Git is read-only for agents.** `status`, `diff`, `log`, `show` and `blame` only. The user runs `git init`, commits and everything else; give them the exact commands.
3. **No secrets or personal data.**
   - Do not read or copy any `.env*` file, including `noot-react/.env.development`.
   - Do not copy `noot-react/data/` (the user's real notes) or `noot-react/example-data/` (a copy of real notes).
   - Use synthetic notes in tests.
4. **Dependencies:** add only those listed under **Dependencies**. Anything else needs the user's approval with a reason, and never an invented package name.
5. **Scope:** stay inside this plan. Note other problems under **Notes and findings** instead of fixing them. Never edit `~/Desktop/noot-react`.
6. **No servers, SSH or infrastructure tools.** Never take actions on production systems.
7. **Before finishing any step:** run `npm test` and `npm run lint`, record the result in the Progress log, and summarise what changed and why.
8. **Privacy:** don't put the user's name or email into `package.json`, the installer metadata or any request to an outside service without asking (see D8).

### Environment limits

These apply when the agent runs in Claude Code's sandbox.

- **Writes:** the sandbox only allows writing inside the session's working folder. Run the session from `~/Desktop/noot-desktop`. Reading `~/Desktop/noot-react` is fine.
- **Downloads:** `npm install electron` downloads an Electron binary of about 100 MB from GitHub. `electron-builder` downloads packaging tools on its first build. If the network proxy blocks a host, report the host to the user; do not work around it.
- **No windows:** the agent usually cannot open app windows from the sandbox. Anything that needs a window (the Step 2 spike, smoke tests, installer checks) is run by the user, and the agent records the result the user reports.
- **This machine:** Linux (kernel 6.14), Node v22.18.0, npm 10.9.3. The project needs Node 20.19 or newer.

---

## Decisions

| ID | Decision | Status | Notes |
| --- | --- | --- | --- |
| 2026-12-22 | Local signup origin | Allowed the localhost alias for the configured Vite development origin, with regression coverage for signup and rejected foreign origins. | `npm test`: 211/211 pass; `npm run lint`: pass; `npm run format:check`: pass. |
| 2026-12-22 | **Server storage:** one SQLite database, `DATA_DIR/noot.db`, through the built-in `node:sqlite` (no new dependency; Node >= 22.16 for `backup()`). It holds users, password hashes, hashed session tokens, notes, history, tags, image bytes, and user and note preferences. Electron keeps no database. | Approved by the user on 2026-12-22, with these requirements: images linked to notes and revisions; no silent loss in migration; completion recorded and unimported legacy data refused; browser preferences imported per setting without overwriting; tested live backup and restore; any non-empty password kept. | Notes are keyed `(user_id, id)`; tags, revisions, links and note preferences use composite foreign keys to that key, so rows cannot cross accounts. Image links use NO ACTION foreign keys, so a linked image cannot be deleted; new uploads stay unlinked during the 1-hour grace period. Conflicts use `BEGIN IMMEDIATE` and `UPDATE … WHERE revision = ?`, and the 409 `{error, note}` response is unchanged. The first-start migration is staged in a temporary database, verified, re-fingerprinted and then hard-linked into place. `node:sqlite` still prints an `ExperimentalWarning`. |
| 2026-12-22 | Launcher cleanup | Stopped an orphaned local server and made terminal hangup clean up Node, Vite, and Electron. | Hangup smoke test: ports 3101 and 5173 free; `npm test`: 210/210 pass; `npm run lint`: pass. |
| D1 | **Technology:** Electron, with electron-builder for the installers. | Chosen by agent | The user said "any tech you choose". Electron runs Node, so the existing backend runs unchanged, and it renders with Chromium, the same engine the app is tested in now. Tauri was rejected: its backend is Rust, so the ~750-line `store.js` would need a rewrite, and its Linux window engine is WebKitGTK. |
| D2 | **How the window talks to the backend:** a custom `app://noot/` protocol handled in the main process. No local HTTP port. | **Spike passed** on 2026-11-25 (agent run; see **Notes and findings**). Waiting for the user to confirm. | Avoids port conflicts and keeps the API private to the app. Gives one stable origin, so `localStorage` preferences survive restarts. `src/api.js` and the `/attachments/...` links stored in notes keep working unchanged. **Fallback** if the spike fails: run the HTTP adapter on a fixed loopback port (e.g. `127.0.0.1:47321`), with a single-instance lock. |
| D3 | **Notes folder:** the desktop app starts with its own folder (`Documents/noot`) and its own settings file. Existing notes move across with Export in noot-react, then Import in the desktop app. The user can also switch folders in Settings → Storage. | **Confirmed** by the user, 2026-11-25 | **Never let both apps use the same folder at the same time.** `store.js` keeps notes in memory and rewrites the whole `notes.json` on each save, so the last one to save overwrites the other's edits. |
| D4 | **The `/katex/` route:** drop it, and drop its one server test (`serves local KaTeX assets…`). | **Confirmed** by the user, 2026-11-25 | The interface bundles KaTeX through Vite (`src/main.jsx`, `src/components/Preview.jsx`), so nothing calls the route. |
| D5 | **Platforms for version 1:** Linux (AppImage and `.deb`). Windows (`nsis`) and macOS (`dmg`) get build scripts only. | **Confirmed** by the user, 2026-11-25 | A macOS build must run on a Mac. Windows builds are easiest on Windows. Unsigned builds show a SmartScreen warning on Windows; on macOS the user must right-click the app and choose Open. |
| D6 | **App name and ID:** product name `noot`, app ID `app.noot.desktop`, package name `noot-desktop`. | **Confirmed** by the user, 2026-11-25 | |
| D7 | **Layout:** the backend modules stay at the repo root, as in noot-react. | Chosen by agent | Keeps diffs between the two projects readable. |
| D8 | **Author and maintainer for the `.deb`:** the `.deb` format requires them. | Needs user input | Ask the user. Do not fill in their name or email yourself. |
| D9 | **App icon** | Needs user input | Use electron-builder's default icon until the user supplies one (`build/icon.png`, 1024×1024). |
| D10 | **Running unpackaged Electron on Ubuntu 24.04** (`npm run app`, the spike). Ubuntu restricts unprivileged user namespaces (`kernel.apparmor_restrict_unprivileged_userns=1`), so Electron's Chromium sandbox aborts unless one of these is done: (a) `sudo chown root:root node_modules/electron/dist/chrome-sandbox && sudo chmod 4755 node_modules/electron/dist/chrome-sandbox`, which must be redone after every reinstall of Electron; (b) an AppArmor profile that allows user namespaces for that binary (Ubuntu's recommended approach); (c) `--no-sandbox`, for development only, which weakens isolation. | Needs user input | Found in Step 2 (R9). The user runs any `sudo` command; the agent does not. Option (c) must never reach the packaged app. |

---

## Architecture

The app lives in `noots/`. Run all `npm` commands in this plan from that directory. App file paths below are relative to `noots/` unless stated otherwise. `README.md`, `PLAN.md` and the repository `.gitignore` stay at the repository root.

```
noot desktop (Electron)
├─ Window (Chromium; no Node access in the page: contextIsolation, sandbox)
│    loads app://noot/
│    React UI copied unchanged from noot-react
│    fetch('/api/...')            <img src="/attachments/<uuid>.png">
│              │                            │
├─ Main process (Node) ◄────────────────────┘   via protocol.handle('app', …)
│    electron/protocol.js   checks host is "noot", adds CSP, calls the router
│    router.js              ported from server.js: Request in, Response out
│    store.js / storage.js / attachments.js   (copied unchanged)
│    maintenance.js         startup attachment sweep and hourly retention sweep
└─ notes folder on disk: notes.json + attachments/   (default: Documents/noot)

Development only (browser with live reload, as today):
  Vite on :5173  ──proxy /api, /attachments──►  dev-server.js on :3101
  (dev-server.js wraps router.js in node:http and keeps the Host/Origin checks)
```

### Target file layout

```
noot-desktop/
├─ README.md             current run guide and architecture; installer instructions to follow
├─ PLAN.md               this file
├─ .gitignore            ignores generated app files
└─ noots/                the complete app project
   ├─ package.json       new: based on noot-react's; adds Electron scripts and the "build" config
   ├─ package-lock.json  copied, then updated by npm install
   ├─ index.html         copied unchanged
   ├─ vite.config.js     copied unchanged (proxies /api and /attachments to 3101)
   ├─ eslint.config.js   copied; add release/ and .dev/ to ignores; include electron/**
   ├─ .prettierrc.json   copied unchanged
   ├─ LUCIDE-LICENSE.txt copied unchanged (licence for the icon set)
   ├─ store.js           copied unchanged
   ├─ storage.js         copied unchanged
   ├─ attachments.js     copied unchanged
   ├─ router.js          NEW: port of server.js request handling
   ├─ dev-server.js      NEW: node:http adapter for the router (dev and tests)
   ├─ maintenance.js     NEW: sweeps that server.js ran on startup and every hour
   ├─ electron/
   │  ├─ main.js         NEW: app lifecycle, window, menu, links, quit flush
   │  └─ protocol.js     NEW: app:// handler around the router
   ├─ build/             electron-builder resources (icon.png when supplied)
   ├─ public/            copied unchanged (icons.svg)
   ├─ src/               copied unchanged (React UI)
   └─ test/              copied; server.test.js setup retargeted; new router, protocol and maintenance tests
```

---

## Facts about the source project (`~/Desktop/noot-react`)

These were verified on 2026-11-25. Recheck before relying on line numbers.

- **Stack:** React 19.2, Vite 7.2, Tailwind 4.3 (through `@tailwindcss/vite`), KaTeX 0.18.2, ESLint 9, Prettier 3.8.5, concurrently 9. `"type": "module"`.
- **Scripts in noot-react:**
  - `dev`: `concurrently` runs `node --env-file=.env.development server.js` and `vite --host 127.0.0.1`.
  - `test`: `npm run build && node --test`.
  - `lint`: `eslint . && node --check` on each backend file.
- **The interface reaches the backend only through `src/api.js`,** using relative `/api/...` URLs and `fetch`. `downloadBackup()` reads the `Content-Disposition` header. `uploadImage()` POSTs the raw file with its MIME type.
- **Image links are stored inside note bodies** as `/attachments/<uuid>.<png|jpg|gif|webp>` (`attachments.js:70`). Changing this URL shape would break existing notes, so keep it.
- **`src/lib/clipboard.js:36`** checks `url.origin === location.origin` for attachments. The `app://` scheme must be registered as `standard` so that origins work.
- **Browser features in use:**
  - `localStorage` (`src/lib/preferences.js`; theme and preferences)
  - `window.print()` (`src/App.jsx`)
  - `navigator.clipboard.write` with `ClipboardItem`, which needs a secure context, so the scheme must be `secure`
  - an `<a download>` blob link (`src/lib/download.js`); Electron shows a Save dialog by default
  - `<input type=file>` for import
- **The folder picker is built into the interface** (`src/components/FolderPicker.jsx` calls `/api/folders`). No native dialog is needed for version 1.
- **Store (`store.js`):**
  - Notes are cached in memory after the first read.
  - Writes are queued one at a time and go through a temp file plus `rename`.
  - `flush()` waits for pending writes.
  - Retention: trash and ordinary history versions expire after 7 days. Versions marked **Keep** stay.
- **Storage (`storage.js`):**
  - `createStorage({ settingsFile, defaultDir, legacyDir, legacySettingsFile })`.
  - `withRequest(fn)` runs API requests one at a time so that switching folders is safe.
  - `relocate()` copies notes into an empty new folder.
  - noot-react keeps its settings in `~/.noot-react/settings.json`.
- **`server.js` main block, which the desktop app must reproduce:**
  - Creates the storage, listens on `127.0.0.1`.
  - Sweeps unused attachments once at startup.
  - Every 60 minutes, calls `store.sweep()` and then sweeps attachments again, using `.unref()` on the timer.
  - Unused attachments younger than one hour are kept.
- **Size limits:** JSON bodies 2 MB, import 128 MB, images 10 MB (`attachments.maxBytes`).
- **Tests:** 11 files and about 2,500 lines, run with `node:test`. `test/server.test.js` has 37 tests. Its setup calls `createApp({ store, attachments })` and `server.listen(0, '127.0.0.1')`, then uses real `fetch`. It needs `dist/`, which `npm test` builds.

### API parity checklist (router.js must match server.js)

| Path | Methods and behaviour |
| --- | --- |
| `/api/notes` | GET: list. Query parameters: `q`, repeated `tag`, and `trash`, `archived`, `favorites` (each `=1`). POST: create (201). |
| `/api/notes/lookup` | GET `?title=`. Must be matched **before** the `:id` route. |
| `/api/notes/:id` | GET: returns the note with an `ETag: "<revision>"` header. PUT: an `If-Match` header becomes `ifRevision`; `*` or no header means no precondition. DELETE: moves the note to trash (204). |
| `/api/notes/:id/history` | GET. |
| `/api/notes/:id/restore` | POST `{ revisionId }`. |
| `/api/notes/:id/history/:revisionId/keep` | POST `{ name }`; DELETE. |
| `/api/notes/:id/backlinks` | GET. |
| `/api/notes/:id/recover`, `/archive`, `/unarchive` | POST. |
| `/api/notes/:id/forever` | DELETE: purges the note (204), then sweeps attachments. |
| `/api/trash` | DELETE: empties the trash, then sweeps attachments. |
| `/api/titles`, `/api/tags`, `/api/tasks` | GET. |
| `/api/settings` | GET `{ notesDir, defaultDir, unavailableDir }`. PUT `{ notesDir }` calls `storage.relocate`. |
| `/api/folders` | GET `?path=` (defaults to the notes folder, then the home folder). |
| `/api/attachments` | POST with a raw body. Larger than `maxBytes`: 413. A `ValidationError`: 415. Success: 201. |
| `/api/export` | GET. Version 2 backup with images. `Content-Disposition` header. 413 if the backup is over 128 MB. |
| `/api/import` | POST, up to 128 MB. For version 2, checks that every image the notes reference is included. If the import fails, removes the images it added. |
| `/attachments/<name>` | GET. `Cache-Control: public, max-age=31536000, immutable` and `nosniff`. 409 if no notes folder is chosen. |
| `/katex/...` | Depends on D4. |
| Anything else | Static GET from `dist/` with a MIME allow-list; `/` serves `index.html`. Blocks `../` traversal. |
| Cross-cutting | 409 `Choose a notes folder…` for any API call except settings and folders while no notes folder is set. 405 with an `Allow` header. Malformed percent-encoding: 404. Errors map as follows: RequestTooLarge 413, UnsupportedMediaType 415, ValidationError or SyntaxError 400, ConflictError 409 `{ error, note }`, anything else 500. Requests to `/api` and `/attachments` go through `storage.withRequest`. |
| HTTP adapter only | Host must be `localhost` or `127.0.0.1` (otherwise 403). `Origin` must be `http://<host>` or the dev origin (otherwise 403). |

---

## Dependencies

| Package | Kind | Why |
| --- | --- | --- |
| `electron` | devDependency | The desktop runtime. electron-builder requires it to be a devDependency. |
| `electron-builder` | devDependency | Builds the AppImage, `.deb`, NSIS `.exe` and `.dmg`. |
| `react`, `react-dom`, `katex` | move from dependencies to devDependencies | Vite bundles them into `dist/`, so they don't need to ship inside the app. The main process uses only Node built-ins and local files. |

Everything else is copied from noot-react's `package.json` and `package-lock.json`. Do not add anything else without the user's approval.

---

## Steps

### Step 0: Setup (user)
- [x] Create `~/Desktop/noot-desktop` and this `PLAN.md`. Done by an agent on 2026-11-25.
- [ ] User runs `git init` in `~/Desktop/noot-desktop`, and commits when they choose to.
- [x] User opens a Claude Code session in `~/Desktop/noot-desktop`, because the sandbox only writes inside the working folder. Verified 2026-11-25.
- [x] User approves this plan and answers D3, D4, D5 and D6. Done 2026-11-25.
- [ ] User answers D8 and D9. Needed before Step 5; the agent asks then.

### Step 1: Copy the project and confirm the starting point
- [x] Copy the files marked "copied" in **Target file layout** from `~/Desktop/noot-react`, plus `server.js` temporarily so the baseline runs.
  - Do **not** copy `data/`, `example-data/`, `dist/`, `node_modules/`, any `.env*` file, `.git`, `.idea`, `.vscode`, `.serena`, `.claude`, `.mcp.json`, or shell dotfiles.
  - Done 2026-11-25. Verified byte-identical with `diff -rq` and `cmp`. `src/.claude/` (a Claude Code artifact inside noot-react's `src/`) was left out.
- [x] Write the new `package.json`: name `noot-desktop`; scripts and engines copied for now. Write `.gitignore`.
  - The copied `dev` script reads `.env.development`, which is not copied. Leave it until Step 3 replaces it. Only `test` and `lint` are run in this step.
- [x] `npm ci`. 188 packages, 0 vulnerabilities.
- **Done when:** `npm test` and `npm run lint` pass in noot-desktop with no source changes. Record the test count in the Progress log.

### Step 2: Install Electron and run the protocol spike (de-risks D2)
- [x] `npm install --save-dev electron electron-builder` (see **Dependencies**). Record the installed versions under **Notes and findings**. Check the current Electron docs for anything version-specific, for example through context7 `/electron/electron`. Done 2026-11-25: Electron 45.5.0 and electron-builder 26.18.0. `react`, `react-dom` and `katex` moved to devDependencies with unchanged versions.
- [x] Write a throwaway `spike/post-body.js`. Done 2026-11-25. Added `spike/setup.js` for the steps that must run before `ready`. Also tests a `File` body (like `uploadImage`) and a 100 MB JSON body (like `importBackup`).
  1. Register `app` as privileged: `standard`, `secure`, `supportFetchAPI`.
  2. Use `protocol.handle` to serve a page that runs `fetch('/echo', { method: 'POST', headers: {'Content-Type': 'application/json'}, body })` for a 3 MB JSON body and a 1 MB binary body.
  3. The handler replies with the byte count and content type it received, read through `request.body`.
  4. The main process prints the results and quits.

  Also confirm that `localStorage` persists on `app://noot` across runs, and that `navigator.clipboard` is available there.
- [x] The user runs `npx electron spike/post-body.js` and reports the output, unless the agent can run Electron itself. The agent ran it on 2026-11-25, headless, with `--no-sandbox --ozone-platform=headless --disable-gpu` (see D10). RESULT: PASS. A run by the user is optional.
- [ ] User confirms D2, then the agent deletes `spike/` and `.dev/spike-userdata/`.
- **Done when:** both bodies arrive intact with the right content type. D2 then becomes Confirmed. If not, switch D2 to the loopback fallback, record why, and adjust Steps 3 and 4. Delete `spike/` afterwards.

### Step 3: Port server.js to router.js (test-first)
- [ ] Write `test/router.test.js` first and confirm it fails. It calls `createRouter({ store, attachments, publicDir })(new Request('app://noot/...'))` directly and covers:
  - create, read, update and delete
  - ETag and `If-Match`, including a 409 conflict
  - 405 with an `Allow` header
  - 409 when no notes folder is set (using a storage with `store: null`)
  - 413 for an oversized body sent **without** a `Content-Length` header, reading the body stream with a limit
  - 415 for a wrong content type
  - static `index.html` and `/assets/*`
  - traversal rejection
  - attachment upload, then GET with the cache headers
  - export headers
- [ ] Implement `router.js`: `createRouter({ storage } | { store, attachments }, { publicDir })` returns `async (Request) => Response`. Port `ROUTES`, the error mapping, `fixedStorage` and the static, attachment and (per D4) KaTeX serving from `server.js`. Leave out the Host and Origin checks; those belong to the HTTP adapter.
- [ ] Write `test/maintenance.test.js` first and confirm it fails: the startup sweep runs, the interval runs `store.sweep()` and then the attachment sweep, `stop()` clears the timer, and a storage with no store is skipped. Inject the timers.
- [ ] Implement `maintenance.js`: `startMaintenance(storage, { intervalMs = 3_600_000, graceMs = 3_600_000, setInterval, clearInterval })` returns `{ stop }`.
- [ ] Implement `dev-server.js`:
  - `createDevServer({ storage } | { store, attachments }, { publicDir, devOrigin })` returns a `node:http` server.
  - It keeps the Host and Origin checks from `server.js:410-425`, with `devOrigin` replacing `process.env.DEV_ORIGIN`.
  - It turns the incoming request into a `Request`, passing the body as a stream (`Readable.toWeb(req)`, `duplex: 'half'`) so the router's size limits apply.
  - It writes the router's `Response` back to Node's response object.
  - Main block:
    - listens on port 3101 at `127.0.0.1`, with `devOrigin` set to `http://127.0.0.1:5173`
    - settings in `./.dev/settings.json`, notes folder `./.dev/notes`, so development never touches the user's real notes
    - calls `startMaintenance`
- [ ] Retarget `test/server.test.js` setup **only**: import `createDevServer` from `../dev-server.js` instead of `createApp` from `../server.js`. Change no assertions. Per D4, the KaTeX test is removed only if the user confirmed that.
- [ ] Delete the temporary `server.js`. Update `package.json`:
  - `dev`: `concurrently -k "node dev-server.js" "vite --host 127.0.0.1"`
  - the `lint` `node --check` list: `router.js`, `dev-server.js`, `maintenance.js`, `store.js`, `storage.js`, `attachments.js`
- **Done when:** all copied tests pass unchanged apart from the server test setup lines; the new tests pass; `npm run lint` passes; `npm run dev` works in a browser (the user checks).

### Step 4: Electron shell
- [ ] Write `test/protocol.test.js` first and confirm it fails. `createProtocolHandler(router, { host: 'noot' })`:
  - Returns 404 for any other host.
  - Passes `app://noot/...` through to the router.
  - Adds a `Content-Security-Policy` header to `text/html` responses.
- [ ] Implement `electron/protocol.js`. Starting CSP; verify it in the app and loosen it only with a recorded reason:
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`.
  Why these: KaTeX and React use inline styles, `https:` images keep external images in notes working as they do in the browser, and the clipboard code fetches attachments, which `connect-src 'self'` covers.
- [ ] Implement `electron/main.js` (ES modules; set `"main": "electron/main.js"` in `package.json`):
  - Call `protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])` **before** `ready`.
  - `app.requestSingleInstanceLock()`. A second launch focuses and restores the existing window.
  - On `whenReady`:
    1. Create the storage with `settingsFile: join(app.getPath('userData'), 'settings.json')` and `defaultDir: join(app.getPath('documents'), 'noot')` (per D3; no legacy options).
    2. `createRouter({ storage }, { publicDir: join(app.getAppPath(), 'dist') })`.
    3. `protocol.handle('app', createProtocolHandler(router, { host: 'noot' }))`.
    4. `startMaintenance(storage)`.
    5. Create the window.
  - `BrowserWindow`: about 1280×800, `show: false` until `ready-to-show`, `webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }`, no preload, `loadURL('app://noot/')`.
  - Links: `setWindowOpenHandler` opens `http:`, `https:` and `mailto:` with `shell.openExternal` and always returns `{ action: 'deny' }`. `will-navigate` cancels any navigation away from `app://noot/` and opens it externally where it is safe.
  - Menu: use role-based items. On macOS: the app menu plus Edit (undo, redo, cut, copy, paste, select all), View (zoom; DevTools only when not packaged) and Window. **No accelerator may take a shortcut the app uses:** Ctrl/Cmd+N, S, K, F, T, Shift+T, `/`, B and I.
  - Quit: on `before-quit`, wait for `storage.store?.flush()` once, then quit, so no pending write is lost.
  - Standard lifecycle: `window-all-closed` quits except on macOS; on macOS, `activate` reopens the window.
- [ ] Scripts:
  - `"app": "vite build && electron ."`
  - keep `"build": "vite build"`
- **Done when:** `npm test` and `npm run lint` pass, and the user runs `npm run app` and the **Smoke-test checklist** passes. Record any failures under **Notes and findings**.

### Step 5: Packaging
- [ ] Add a `"build"` section to `package.json` (electron-builder):
  - `appId` and `productName` from D6
  - `directories: { output: "release", buildResources: "build" }`
  - `files: ["dist/**", "electron/**", "router.js", "maintenance.js", "store.js", "storage.js", "attachments.js", "package.json"]` (`dev-server.js` is not shipped)
  - `linux: { target: ["AppImage", "deb"], category: "Office" }`
  - `win: { target: "nsis" }`
  - `mac: { target: "dmg", category: "public.app-category.productivity" }`
  - author and maintainer from D8; icon from D9
- [ ] Scripts:
  - `"dist": "vite build && electron-builder"`
  - `"dist:linux"`, `"dist:win"` and `"dist:mac"`, the same with `--linux`, `--win` and `--mac`
- [ ] Run `npm run dist:linux`. Confirm the files in `release/` and record their sizes.
- [ ] The user installs and runs them:
  - `.deb`: `sudo apt install ./release/<file>.deb`
  - AppImage: `chmod +x`, then run it. Ubuntu 22.04 and later may need `libfuse2`; on 24.04 the package is `libfuse2t64`.
  - Then repeat the smoke tests in the installed app.
- **Done when:** the installed app passes the smoke tests, appears in the launcher, and uninstalls cleanly. Notes in `Documents/noot` must remain after uninstalling.

### Step 6: Documentation and finish
- [ ] Complete root `README.md`: the current app guide was written 2026-12-18; add how to install on each OS (including the warnings for unsigned builds), where desktop notes and settings live, how to move notes from noot-react (D3), development (`npm run dev`, `npm run app`), and building (`npm run dist:*`) when those commands exist.
- [ ] Final `npm test` and `npm run lint`. Check off the **Definition of done**. Summarise what changed for the user, and give them suggested git commands to commit.

---

## Smoke-test checklist

The user runs this in the app: first with `npm run app` in Step 4, then in the installed app in Step 5.

- [ ] The app opens in its own window. Launching it again focuses the same window.
- [ ] On first run it uses `Documents/noot`. Settings → Storage shows that folder, and switching folders works.
- [ ] New note (Ctrl/Cmd+N). Type, wait, quit, reopen: the text is still there.
- [ ] Theme change survives a restart (`localStorage` stays on one origin).
- [ ] Markdown: preview, split view, the toolbar, checklists, Tasks list, `[[Wiki link]]` opens or creates a note, backlinks.
- [ ] LaTeX note renders math (KaTeX fonts load, and the CSP blocks nothing; check the DevTools console when not packaged).
- [ ] Paste and drag a PNG and a JPEG. The image shows, and still shows after a restart.
- [ ] An external `https://` link in a note opens the system browser and does not replace the app window.
- [ ] An external `https://` image in a note displays.
- [ ] Print opens the print dialog. Copy puts formatted content, with images, on the clipboard.
- [ ] Export opens a Save dialog and writes JSON. Import of that file works.
- [ ] History: restore, Keep, rename. Archive and unarchive, trash, restore, delete forever, empty trash.
- [ ] Every keyboard shortcut in the noot-react README works and none is taken by the menu.
- [ ] Copy and paste in text fields works (Edit menu roles, especially on macOS).

---

## Risks

| ID | Risk | Mitigation |
| --- | --- | --- |
| R1 | Custom-protocol POST bodies are missing or truncated. | Run the spike in Step 2 first. Fallback: loopback HTTP on a fixed port (D2). |
| R2 | Both apps write the same notes folder at once and lose edits. | Separate folder by default (D3). The README warns against sharing a folder. |
| R3 | The CSP breaks KaTeX, inline styles or external images. | Start with the CSP in Step 4 and check the console during smoke tests. Loosen it only with a recorded reason. |
| R4 | Unsigned installers trigger OS warnings. | Document the workaround. Signing is in the backlog. |
| R5 | Sandbox limits: writes, downloads, no windows. | The user runs anything needing a window. Report blocked hosts instead of working around them. |
| R6 | Menu accelerators override the app's shortcuts. | Explicit menu template plus a smoke-test item. |
| R7 | The two projects drift apart over time. | Same file layout (D7). Port interface fixes between them deliberately. |
| R8 | An app update or uninstall deletes notes. | Notes live outside the app bundle (`Documents/noot`) and settings live in `userData`. Verify in Step 5. |
| R9 | On Ubuntu 24.04, Electron's Chromium sandbox aborts because unprivileged user namespaces are restricted. Found in Step 2. | Development: the user picks an option under D10 before Step 4. Packaging: in Step 5, check what electron-builder 26's `.deb` and AppImage do about `chrome-sandbox` and AppArmor, and test both on this machine. Never ship `--no-sandbox`. |

---

## Backlog (not in version 1)

- Code signing and notarisation: an Apple Developer account and a Windows certificate.
- CI builds on all three operating systems; the Netstock standard is GitLab CI.
- Automatic updates (`electron-updater`), which need somewhere to host releases.
- A native folder picker (`dialog.showOpenDialog`) through a minimal preload.
- Remembering the window size and position; a tray icon; a "Recent notes" menu.
- An end-to-end Electron smoke test (for example Playwright's Electron support). This is a new dependency and needs approval.

---

## Notes and findings

- 2026-12-22: SQLite storage. The read-only dry run (`npm run migrate:db -- --dry-run`) on `.dev/data` reported that it can be imported: 2 accounts, 21 notes, 8 saved versions, 0 images, 4 sign-ins kept. Nothing was written, and no note content was printed. Later, a local server run started outside this agent imported it into `.dev/data/noot.db` (recorded at 2026-12-22T12:56:23Z). A read-only check found the same counts, `quick_check` ok, the JSON files still in place, and 4 user and 3 note preferences imported from a signed-in browser. A synthetic end-to-end run in `$TMPDIR` confirmed the first-start import, an HTTP 409 for a stale second-client save, a live backup, a clean SIGTERM shutdown (no WAL left), and a restore with a `pre-restore` safety copy. The server summary assertion now covers `renderType` and `previewSource`; the full suite passes. `storage.js` is no longer used by the hosted server.
- 2026-12-22: A local signup request showed `Forbidden origin`. The running server accepted `http://127.0.0.1:5173` but rejected `http://localhost:5173`. The hosted server now accepts both loopback names only when the Vite development origin is explicitly configured; other origins remain blocked. The active development server must be restarted to load the fix.
- 2026-12-22: A closed terminal left `node server.js` listening on port 3101. The specific orphan process was stopped and both development ports are free. The local launcher now handles SIGHUP and cleans up its child process groups on exit. A hangup smoke test stopped Node, Vite, and Electron and freed both ports.
- 2026-12-21: Added `npm run local` to start the browser development server and Electron from one terminal, print the web URL after readiness, install dependencies on a fresh checkout, and reuse a healthy existing local server. A smoke run reused the already running server and launched Electron. The launcher removes `ELECTRON_RUN_AS_NODE` from the desktop child because that variable was set in the agent's terminal environment and prevented Electron from opening as a desktop process.
- 2026-12-21: User reported the unpackaged Electron SUID sandbox error. `node_modules/electron/dist/chrome-sandbox` is owned by the regular user with mode `755`. README now gives the root-owned `4755` repair commands. Per D10, the user runs any `sudo` command; this agent did not change ownership or permissions.
- 2026-12-21: The AppImage build completed (121 MB). The Debian build command completed with synthetic homepage and maintainer values; that test package was removed. A distributable `.deb` needs real maintainer and homepage metadata. A deployed HTTPS URL was not supplied, so the app could not be smoke-tested against a live host.
- 2026-12-21: Added an explicit loopback HTTP override for unpackaged Electron so the browser and desktop windows can use the same local development server. Packaged Electron still requires HTTPS.
- 2026-12-21: Hosted server now uses account sessions, per-account file folders under one server data directory, CSRF tokens, and revision preconditions. The old file format is retained and `migrate.js` copies a legacy folder into an account without changing the source. The Electron client loads the deployed HTTPS site and has no local store. Folder browsing and storage path controls were removed from the React interface.
_Agents: add dated entries here (versions installed, spike results, CSP changes, surprises)._

- 2026-11-25: Plan created from a read-only review of noot-react. No files in noot-react were changed.
- 2026-11-25 (Step 1): Baseline is 205 tests in 15 suites across 11 files; `test/server.test.js` has 37, as expected. All pass.
- 2026-11-25 (Step 1): `vite build` warns that a chunk is larger than 500 kB (the "Adjust chunk size limit… build.chunkSizeWarningLimit" message). This was already true in noot-react and is out of scope. Code-splitting KaTeX could fix it later.
- 2026-11-25 (Step 1): `npm ci` warns that `eslint@9.39.5` is no longer supported. This comes from noot-react's lockfile. Moving to ESLint 10 is out of scope.
- 2026-11-25 (Step 1): noot-react's `package.json` lists `eslint-plugin-react-refresh`, but `eslint.config.js` doesn't use it. It was copied unchanged.
- 2026-11-25: Serena created `.serena/` in this folder for its project settings. Before the first commit, the user should decide whether to commit it or add it to `.gitignore`.
- 2026-11-25 (Step 2): **Versions:** `electron` 45.5.0 (Chrome 156.0.8078.109, Node 24.22.3 in the main process) and `electron-builder` 26.18.0. The versions of all packages already in the lockfile are unchanged.
- 2026-11-25 (Step 2): **Electron 45 has no npm install script.** The binary (274 MB unpacked) downloads on first `require('electron')`, or explicitly with `node node_modules/electron/install.js`, and is checked against the bundled `checksums.json`.
- 2026-11-25 (Step 2): **npm and Electron downloads in the sandbox.**
  - `~/.npm/_cacache` is read-only, so use `npm … --cache "$TMPDIR/npm-cache"`. Plain `npm ci` worked only because everything was already cached.
  - `@electron/get` uses Node's `fetch`, which ignores `HTTPS_PROXY` unless `ELECTRON_GET_USE_PROXY=true` is set. It is a documented option. Also set `electron_config_cache="$TMPDIR/electron-cache"`.
  - electron-builder will probably need the same treatment in Step 5.
  - No host was blocked.
- 2026-11-25 (Step 2): **`npm audit`: 6 moderate findings**, all in electron-builder's build-time tooling (`minimatch` 7–11 through `@electron/universal`, `app-builder-lib`, `dmg-builder` and `electron-builder-squirrel-windows`). None of it ships inside the app. The only fix offered is downgrading to electron-builder 24.13.3, which is a breaking change, so it was left alone. Deprecation warnings (`rimraf@2`, `glob@7`, `inflight`, `boolean`) come from the same tree.
- 2026-11-25 (Step 2): **Spike result: PASS.** Agent run, headless, with `--no-sandbox` because of R9.
  - A 3 MB JSON string, a 1 MB `Uint8Array`, a 1 MB `File` (`image/png`) and a 100 MB JSON string all arrived byte-exact (matching SHA-256) with the right `Content-Type`, read through `request.body`.
  - `location.origin` is `app://noot`. `isSecureContext`, `navigator.clipboard.write` and `ClipboardItem` are all available. Attachment URLs are same-origin.
  - The `localStorage` counter went 1 → 2 → 3 across three runs, so it persists.
- 2026-11-25 (Step 2): **Request headers seen by `protocol.handle`:** only `accept`, `content-type` and `user-agent`. There is **no `Content-Length`**, so the router must enforce size limits by counting bytes as it reads the stream; Step 3 already plans this. There is **no `Host` or `Origin`**, so `electron/protocol.js` must check the host from `request.url`.
- 2026-11-25 (Step 2): **ES-module main process:** Electron's docs only guarantee that the side effects of an entry module's *static imports* run before `ready`. The spike's entry top-level also ran before `ready`, but that isn't guaranteed. Proposal for Step 4: put `registerSchemesAsPrivileged` (and anything else that must run before `ready`) in a small statically imported module, for example `electron/schemes.js`. That file isn't in the target layout, so it needs the user's OK.
- 2026-12-18: At the user's request, moved the complete app project into `noots/`. The plan and repository `.gitignore` remain at the repository root. Run app commands from `noots/`.
- 2026-12-18 (React review): `useNoteSession` may leave edits unsaved if the debounce timer fires while an earlier save is still in flight: `save()` returns the existing task, then the dirty draft has no new timer. This is a code-path finding, not yet reproduced in a UI test.
- 2026-12-18 (React review): An image upload callback can outlive the note it started from; after switching notes, its insertion callback can edit the newly open draft. This is a code-path finding, not yet reproduced in a UI test.
- 2026-12-18 (React review): The 205 tests cover the backend and pure UI helpers, but no rendered React component or hook flows. Add focused interaction coverage for autosave and note switching when that work is in scope.
- 2026-12-18 (README): The root guide documents a temporary isolated browser launch using `.dev/browser-notes` and `.dev/browser-settings.json`. It avoids the current `npm start` entry point, which reads `~/.noot-react/settings.json`, and notes that `npm run dev` awaits Step 3. The local launch returned HTTP 200 for `/`.

---

## Progress log

| Date | Step | What happened | Tests / lint |
| --- | --- | --- | --- |
| 2026-12-22 | UX fixes 1–5 | Approved by the user. (1) A failed save shows "Not saved", with a retry countdown, a Retry now button, automatic retries (2s doubling to 30s, and at once on reconnect or focus), one toast per failure streak, and an offline banner. (2) The empty screen no longer says notes stay on this computer; the sign-in screen says "noots" like the sidebar and tab title. The installer name stays `noot`, because renaming it moves Electron's data folder. (3) Theme setting System/Light/Dark, defaulting to System and following OS changes. It is saved only when chosen. The sign-in screen uses theme colours and the last shown theme. (4) Shortcuts come from one table (`src/lib/shortcuts.js`): Ctrl/⌘+K searches, Ctrl+F is left to the browser (it still searches in Electron), Alt/Option+N and +T work in browsers by physical key, and labels match the platform. (5) Text size 100/112/125/140% in Settings, stored as `textSize`. The note menu stays outside the zoom, so it stays correctly placed (user chose not to edit `NoteContextMenu.jsx`). | `npm test`: 326 tests, 322 pass, 4 skipped. `npm run lint`: pass. `npm run format:check`: pass. UI not run in a browser in this sandbox. |
| 2026-12-22 | SQLite storage | Moved all server data into `noot.db` (`db.js`, `db-store.js`, `db-attachments.js`, `db-preferences.js`, `accounts.js`). Added a strict, staged and verified first-start migration with a legacy-data guard (`legacy-import.js`, `data-dir.js`), live backup, verify and restore (`db-backup.js`), and server-backed preferences with per-setting browser import (`/api/preferences`, `src/lib/preferences.js`). Kept the any non-empty password rule. Updated README. | `npm test`: 307 tests, 303 pass, 4 skipped (JSON-only store tests in the SQLite run). `npm run lint`: pass. `npm run format:check`: pass. Synthetic migration, conflict, backup and restore smoke run: pass. Restore is blocked while a server owns the data directory and succeeds after shutdown. |
| 2026-12-21 | Local launcher | Added `npm run local`, startup readiness and shutdown handling, reuse of an existing local server, fixed Vite port, and shorter README launch instructions. Smoke run printed the web URL and launched Electron against the existing server. | `npm test`: 210/210 pass; `npm run lint`: pass; `npm run format:check`: pass. |
| 2026-12-21 | Docs and desktop launch | Shortened README from 1,258 to 707 words, moved local browser and Electron commands to the top, and documented the observed SUID sandbox repair. | `npm test`: 210/210 pass; `npm run lint`: pass. |
| 2026-12-21 | Client preview | Allowed explicit loopback HTTP for unpackaged Electron development, documented browser and desktop launch commands, and verified the Vite page and proxied auth API returned HTTP 200. Packaged Electron still requires HTTPS. | `npm test`: 210/210 pass; `npm run lint`: pass; `npm run format:check`: pass. |
| 2026-12-21 | Hosted scope | Implemented server auth and data isolation, React sign-in, desktop HTTPS shell, migration, deployment docs, and focused tests. Live HTTPS and installed-app smoke tests remain. The Linux AppImage build passed; a Debian build passed with synthetic test metadata and its artifact was removed. | `npm test`: 209/209 pass; `npm run lint`: pass; `npm run format:check`: pass; AppImage and synthetic-metadata Debian builds: pass. |
| 2026-11-25 | 0 | Created `~/Desktop/noot-desktop/PLAN.md`. Plan awaiting user approval. | n/a |
| 2026-11-25 | 0 | User approved the plan and confirmed D3, D4, D5 and D6 as proposed. D8 and D9 deferred to Step 5. | n/a |
| 2026-11-25 | 1 | Copied the project from noot-react (no source changes) and wrote `package.json` (name only changed) and `.gitignore`. Ran `npm ci`. | `npm test`: 205/205 pass. `npm run lint`: pass. |
| 2026-11-25 | 2 | Installed Electron 45.5.0 and electron-builder 26.18.0. Moved `react`, `react-dom` and `katex` to devDependencies. Wrote and ran the protocol spike: PASS. Found R9 (Ubuntu sandbox) and added D10. Waiting for the user to confirm D2. | `npm test`: 205/205 pass. `npm run lint`: pass. |
| 2026-12-18 | Layout | Moved app files into `noots/` and updated plan paths. No source code changed. | `npm test`: 205/205 pass (local HTTP tests needed loopback binding permission in this sandbox). `npm run lint`: pass. |
| 2026-12-18 | Review | Reviewed React structure, effects, async note actions and UI test coverage; recorded code-path findings above. No app source changed. | `npm run format:check`: pass. Latest `npm test`: 205/205 pass; latest `npm run lint`: pass. |
| 2026-12-18 | README | Wrote a root guide for running the current browser app safely, using its features, understanding the code and data paths, and tracking desktop work. | Documented launch served `/` with HTTP 200. No app source changed. |
