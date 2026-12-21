# noot

A notes app for the browser and Electron. Both clients use the same React site, account, API, and server notes. Electron keeps no separate notes store.

## Try both clients locally

Requires Node 20.19 or newer. From the project folder, run:

```bash
npm run local
```

The launcher installs dependencies if needed, starts the local server, opens Electron, and prints the web address: **http://127.0.0.1:5173/**. Open that address in a browser and sign in with the same account. `Ctrl+C` stops the processes the launcher started. If the local server is already running, the launcher uses it and leaves it running when you exit.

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

Use **one Node process per data directory**. Back up `accounts.json` and `users/` together while Node is stopped or from a filesystem snapshot. The server uses secure, HTTP-only cookies under HTTPS, checks request tokens on writes, and serves the site with a content security policy.

## Bring existing notes

The server retains `notes.json` and image files. Each account has a folder under `DATA_DIR/users/`. Existing files are never silently moved or deleted.

1. Create the destination account, then stop the server.
2. Find the old folder containing `notes.json` and `attachments/`. Older installations may record it as `notesDir` in `~/.noot-react/settings.json`.
3. Copy it into the account:

   ```bash
   DATA_DIR=/var/lib/noot npm run migrate -- user@example.com /path/to/old-notes
   ```

The source stays intact. Migration refuses to overwrite an account folder. If that account already has notes, use **Settings → Backup → Import notes** instead. An import replaces notes with matching IDs.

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

Edits save automatically. When two clients edit the same note, a revision conflict offers **Keep mine** or **Reload theirs**. Notes and images are shared; display preferences stay on each client. Accounts have no email verification or password reset. A live HTTPS and installed-app smoke test remains to be done on the target server and operating system.
