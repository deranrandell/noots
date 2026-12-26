# noot

A notes app for the browser and Electron. Both clients use the same site, accounts and server database: `DATA_DIR/noot.db`.

## Try both clients locally

Requires Node 22.16 or newer. Node's built-in SQLite prints an experimental warning. From the project folder, run:

```bash
npm run local
```

The launcher installs dependencies, starts the server, opens Electron and prints the browser address: **http://127.0.0.1:5173/**. Sign in with the same account in both clients. `Ctrl+C` stops what the launcher started. If the server was already running, it stays running.

Local data lives in `.dev/data`. On first start, old JSON data is imported into `.dev/data/noot.db` ([upgrade details](#upgrade-from-json-files)).

### Electron sandbox error on Linux

If Electron says `chrome-sandbox` needs root ownership and mode `4755`, run these commands yourself from this directory:

```bash
sudo chown root:root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
stat -c '%U %G %a %n' node_modules/electron/dist/chrome-sandbox
```

The check should show `root root 4755`. Then retry `npm run local`. Repeat after `npm ci` reinstalls Electron. [Ubuntu's release notes](https://documentation.ubuntu.com/release-notes/24.04/) explain its user namespace restrictions. Keep Electron's sandbox enabled.

### See the built browser site

Stop the local launcher first. Then:

```bash
npm run build
PUBLIC_ORIGIN=http://127.0.0.1:3000 DATA_DIR="$PWD/.dev/data" npm start
```

Open **http://127.0.0.1:3000**. Stop this server before restarting `npm run local` with the same data directory.

## Deploy with HTTPS

1. On the server, run `npm ci` and `npm run build`. Run Node as a dedicated, unprivileged account. Give that account a persistent data directory such as `/var/lib/noot` with mode `0700`.
2. Point DNS for `notes.example.com` at the server. Open ports 80 and 443 for the proxy. Keep Node on its default loopback address.
3. Start Node with the real URL and data directory:

   ```bash
   PUBLIC_ORIGIN=https://notes.example.com DATA_DIR=/var/lib/noot npm start
   ```

4. Put [Caddy](https://caddyserver.com/docs/automatic-https) or another TLS reverse proxy in front of Node. Keep the original [`Host` header](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy):

   ```caddyfile
   notes.example.com {
       encode zstd gzip
       header Strict-Transport-Security "max-age=31536000"
       reverse_proxy 127.0.0.1:3000
   }
   ```

5. Create the first account. To close registration, restart Node with `ALLOW_SIGNUP=false`.

Use **one Node process per data directory**. The server uses secure, HTTP-only cookies under HTTPS, checks request tokens on writes, and serves the site with a content security policy.

## Back up and restore

A backup is safe while the server runs. It copies one consistent snapshot, verifies it, and never overwrites an existing file:

```bash
DATA_DIR=/var/lib/noot npm run backup -- /var/backups/noot/noot-2026-12-22.db
```

To restore, stop the server, then run (the command checks that it has stopped):

```bash
DATA_DIR=/var/lib/noot npm run restore -- /var/backups/noot/noot-2026-12-22.db
```

Restore keeps a safety copy named `noot.db.pre-restore-<time>`. Restart the server and reload open clients afterwards. Notes and sign-ins return to the backup's state.

Keep backups private: they contain password hashes and sign-in data. Backups are created with mode `0600`. Run `node db-backup.js verify <file>` to check one. To back up a running server, use the command above; copying `noot.db` alone can miss writes in `noot.db-wal`.

## Upgrade from JSON files

Earlier versions stored `accounts.json` and `users/<id>/notes.json` with `attachments/` in `DATA_DIR`. Stop the old server, then check what will be imported:

```bash
DATA_DIR=/var/lib/noot npm run migrate:db -- --dry-run
```

The first start, or `npm run migrate:db`, imports accounts, sign-ins, notes, versions, tags and images. IDs and timestamps stay the same. Import verifies a temporary database before putting it in place. It never edits the JSON files.

Import stops with a report if it cannot preserve a note, version or used image. Unused invalid files are reported as warnings. The server also refuses to start if unimported JSON data appears later or imported files change. After checking the import, move `accounts.json` and `users/` out of `DATA_DIR`.

To add a single old notes folder (`notes.json` and `attachments/`, for example from noot-react) to an account that has no notes yet, create the account, stop the server, and run:

```bash
DATA_DIR=/var/lib/noot npm run migrate -- user@example.com /path/to/old-notes
```

If the account already has notes, use **Settings → Backup → Import notes** instead. An import replaces notes with matching IDs.

## Desktop builds

Set `serverUrl` in [electron/server-url.json](electron/server-url.json) to your deployed HTTPS origin before building. `NOOT_URL=https://notes.example.com npm run app` overrides it for an unpackaged launch.

| Command | Output |
| --- | --- |
| `npm run dist:linux` | Linux AppImage in `release/` |
| `npm run dist:deb` | Debian package; set `NOOT_HOMEPAGE` and `NOOT_MAINTAINER` first |
| `npm run dist:win` | Windows installer; build on Windows |
| `npm run dist:mac` | macOS installer; build on macOS |

For the built AppImage, use `NOOT_URL=https://your-noot-domain ./release/noot-1.0.0.AppImage`. Packaged clients require HTTPS. Builds are currently unsigned and use the default Electron icon. The window has sandboxing and context isolation enabled, with no Node access from web content ([Electron security guide](https://www.electronjs.org/docs/latest/tutorial/security/)).

## Other commands and limits

| Command | Purpose |
| --- | --- |
| `npm test` | Build and run tests |
| `npm run lint` | Lint and syntax checks |
| `npm run format:check` | Formatting check |
| `npm run migrate:db -- --dry-run` | Report what a JSON-file import would do |
| `npm run backup -- <file>` / `npm run restore -- <file>` | Live backup; restore with the server stopped |

Edits save automatically. If two clients edit the same note, they can choose **Keep mine** or **Reload theirs**. Notes, images and preferences are shared across clients. Each browser imports its old local preferences on first sign-in; other clients see changes after reloading. If a save fails, the note shows **Not saved** and retries automatically; keep the window open until it saves. **Settings → Appearance** sets the theme (Match system, Light or Dark) and the text size. It also offers eight paired light and dark palettes with previews and custom accent, page and ink colours.

The tour opens on first sign-in and creates a sample note. Replay it from Help → Tour. A note's **Page** menu can use the current full-width writing area or a paper format such as A4; the choice is saved per note. The title, tags, and controls stay in place. Right-click a misspelled word in Electron for suggestions. **Settings → Writing** has separate Spellcheck and Autocorrect switches. Autocorrect applies to titles and Markdown where supported; raw LaTeX, tags and search stay off.

Limits: no email verification or password reset. The sign-in screen uses the last shown theme or the system setting. Import and backup require a filesystem that supports hard links; large image saves may briefly delay other requests. A live HTTPS and installed-app smoke test remains for the target server and operating system.
