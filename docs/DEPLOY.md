# Deployment

CartiFM is one Node process: API + built SPA + artwork + audio proxy on a single origin. That
keeps cookies, WebSockets and media same-origin, which the player depends on.

## 1. Requirements

| Thing | Why |
| --- | --- |
| Node **22.18+** | native TypeScript execution (type stripping is on by default) and `node:sqlite` behind `--experimental-sqlite` |
| 512 MB RAM, 1 vCPU | SQLite + Express are light; media streaming is proxied, not transcoded |
| Persistent volume | `DB_PATH` and `UPLOAD_DIR` must survive restarts |
| Outbound HTTPS | tracker sync (Google Sheets), audio proxy, Last.fm/ListenBrainz/MusicBrainz |
| WebSocket upgrade | `/socket.io` for Jam |

## 2. Docker

```bash
git clone https://github.com/praalzzzz/CartiFM_2.git cartifm && cd cartifm
cat > .env <<'ENV'
JWT_SECRET=replace-with-64-hex-chars
CORS_ORIGINS=https://cartifm.example.com
ENV
docker compose up -d --build
docker compose logs -f cartifm | head -40
```

First boot prints either the configured `OWNER_SETUP_TOKEN` or a generated one. Claim it at
`https://your.domain/owner` immediately, then remove `OWNER_SETUP_TOKEN` from the environment
and restart (the token is single-use either way).

### Behind Caddy

```caddyfile
cartifm.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:4000
}
```

Caddy passes WebSocket upgrades. With nginx add:

```nginx
location /socket.io/ {
    proxy_pass http://127.0.0.1:4000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
}
location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header Host $host;
    proxy_buffering off;   # important for the audio proxy Range requests
}
```

## 3. Bare Node (systemd)

```ini
# /etc/systemd/system/cartifm.service
[Unit]
Description=CartiFM
After=network.target

[Service]
WorkingDirectory=/srv/cartifm
EnvironmentFile=/srv/cartifm/.env
ExecStart=/usr/bin/node --experimental-sqlite apps/api/src/index.ts
Restart=always
User=cartifm

[Install]
WantedBy=multi-user.target
```

```bash
npm ci && npm run build
sudo systemctl enable --now cartifm
curl -fsS http://127.0.0.1:4000/api/health
```

## 4. Platform notes

* **Fly.io / Render / Railway** — deploy the `Dockerfile`, mount a volume at `/data`, set
  `JWT_SECRET` and `CORS_ORIGINS`. Make sure the machine stays on one instance: SQLite is a
  single-writer database, do not scale horizontally without moving to Postgres.
* **Vercel (serverless demo)** — this repository ships a ready deployment:
  `vercel.json` + `api/index.ts` serve the SPA statically and forward `/api/*` to the same
  Express app inside a Node function. It is a **demo tier**, not the production topology:

  | Works | Degraded / does not work |
  | --- | --- |
  | Browse eras, songs, versions, search, announcements, Wrapped copy, lyrics, artwork | Data is a fresh re-seed per instance: SQLite is written to `/tmp`, so accounts, likes, playlists and admin edits can disappear when an instance is recycled |
  | Read-only browsing, audio proxying, accounts (stateless JWT) | Jam (Socket.io) needs a long-lived process — the UI shows an explicit "realtime link unavailable" banner |
  | Owner claim, catalog browsing, downloads of authorised audio | Server-side uploads/`/media` are ephemeral, no persistent disk |

  > **Deployment Protection:** new projects inherit the team default
  > `defaultDeploymentProtection.ssoProtection = all_except_custom_domains`, which puts every
  > `*.vercel.app` URL (production included) behind Vercel Authentication. Visitors — and the
  > desktop/mobile shells, which have no Vercel session — get the Vercel login page instead of
  > the app. Turn it off in **Project → Settings → Deployment Protection → Vercel
  > Authentication → Disabled**, or attach a custom domain (custom domains are exempt). The
  > REST API field is `ssoProtection: null` on `PATCH /v9/projects/{id}`; the connector used to
  > create this deployment does not expose it, so it is the one step that cannot be automated
  > from a shell.

  Deploy it yourself with `vercel --prod` (or import the repo in the Vercel dashboard). Set
  `JWT_SECRET` (required in production), `DB_PATH=/tmp/cartifm.db`, `UPLOAD_DIR=/tmp/uploads`,
  `CARTIFM_ROOT=/var/task`, and optionally `OWNER_SETUP_TOKEN` to claim the Owner account.
  For a durable, full-featured instance (Jam, persistent accounts, admin edits) use Docker or
  bare Node below and point `VITE_API_BASE` at it.

* **Vercel (frontend only)** — you can also deploy just `apps/web/dist` and point it at an API
  hosted elsewhere with `VITE_API_BASE` (bearer-token auth is already implemented for
  cross-origin deployments; add the SPA origin to `CORS_ORIGINS`).

## 5. Backups

SQLite in WAL mode:

```bash
sqlite3 /data/cartifm.db ".backup '/backup/cartifm-$(date +%F).db'"
tar czf /backup/uploads-$(date +%F).tgz -C /data uploads
```

Run both from cron; restore by stopping the service, replacing both paths, restarting.

## 6. Tracker sync schedule

Live sync is opt-in (`SYNC_ON_BOOT=1`) or on demand from the console (`Sync now`) or via cron:

```bash
0 */6 * * * cd /srv/cartifm && npm run sync >> /var/log/cartifm-sync.log 2>&1
```

Each run writes a `sync_runs` row (status, imported, updated, message) that the console shows.
Manual edits are protected by `manual_fields`, so a bad import cannot silently destroy a
hand-corrected entry. If Google Sheets is unreachable the run fails and reports it — it never
truncates the catalog.

## 7. Post-deploy checklist

1. `GET /api/health` → `{"ok":true,…}` with a non-zero catalog count.
2. Claim the Owner account, sign in, open `/admin` → Overview shows 0 broken sources (or a
   number you can explain).
3. Play a song end to end; check the browser network tab that `/api/audio/proxy` returns
   `206 Partial Content` for range requests.
4. Create a Jam, open it in a second browser, verify the queue and votes sync.
5. Download an era for offline use, switch the network off, confirm it still plays from
   `/downloads`.
6. `node scripts/probe.mjs` against the deployment (it creates throwaway users).
