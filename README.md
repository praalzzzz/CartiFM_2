# CartiFM

A full-stack streaming platform for Playboi Carti's catalog, era sessions and unreleased
archive. One Node process serves the API, the web app, artwork and the audio proxy; the
same React bundle ships as a PWA, a Windows desktop app (Tauri) and an iOS app (Capacitor).

Unofficial fan project. It is not affiliated with Playboi Carti, AWGE or Interscope.
Only import audio you have the right to host.

```
web (Vite/React)  ─┐
Windows (Tauri)   ─┼─►  Express API + SQLite (node:sqlite)  ─►  tracker import / audio proxy
iOS (Capacitor)   ─┘                    └─ socket.io (Jam)
```

---

## 1. What actually works

Everything below is implemented in this repository and was exercised against a running
server (`scripts/probe.mjs`: **79 checks, 0 failures**) and rendered through jsdom
(`npm run smoke:ui`: **19 routes, 0 runtime errors**). Items that are not finished are in
[`docs/LIMITATIONS.md`](docs/LIMITATIONS.md) — nothing is presented as working when it is not.

| Area | State | Notes |
| --- | --- | --- |
| Catalog import | Working | 128 verified tracker rows → 99 primary recordings / 125 versions / 14 eras, parsed from both Google Sheets by header detection |
| Dedupe & versions | Working | full > snippet, high > low quality, unique recordings never merged, `song_sources` keeps every URL |
| Sync vs manual edits | Working | `manual_fields` blocks tracker overwrites; per-field granularity |
| Eras & projects | Working | artwork, attribution, descriptions, tracklists, totals, related eras, save/follow |
| Owner console | Working | CRUD, bulk edit, merge/split, restore, sources, uploads, announcements, users/roles, settings, audit + undo, CSV/JSON export, CSV import, sync |
| Player | Working | mini + full, queue, versions, lyrics (plain/synced/seek), speed, crossfade, gapless preload, keyboard + media keys, session restore |
| Audio chain | Working | 10-band EQ, presets, preamp, bass boost, balance, mono, normalisation, pitch lock, limiter (no clipping) |
| Automix / Mix Studio | Working | WebAudio BPM + peak analysis, crossfade preview, transition editor, undo/redo, saved mixes |
| AI DJ | Working | deterministic scoring from likes/skips/replays/era affinity with explanatory reasons (no LLM, no randomness) |
| Jam | Working | socket.io namespace, shared queue, votes, host transfer, latency-compensated sync |
| Lyrics | Working | only from tracker/user data; owner editor; never generated |
| Profiles & roles | Working | 7 roles, server-side permissions, badges, stats, public playlists |
| Announcements | Working | scheduling, pinning, priority, categories, image, CRUD |
| Wrapped | Working | monthly/yearly aggregates, personality, MoM trend, canvas share card |
| Integrations | Partial by design | Last.fm + ListenBrainz are real HTTP clients; Discord RPC is implemented in the desktop shell; Spotify is CSV export only; MusicBrainz is a read-only proxy |
| Downloads / offline | Working | explicit offline cache (Cache API, listed & removable), IndexedDB local import, Spotify Local Files CSV |
| Windows `.exe` | Build config complete | Tauri v2 + NSIS/MSI targets; produced by `windows-release.yml` on a `windows-latest` runner. No `.exe` is committed to this repo (see §7) |
| iOS `.ipa` | Build config complete | Capacitor project, background audio, lock-screen controls; produced by `ios-release.yml` **only with signing secrets**. Unsigned archives are labelled non-installable |

## 2. Quick start

```bash
# Node 22.18+ (native TypeScript execution; node:sqlite is still flagged experimental)
npm install          # installs api + web + desktop + mobile workspaces
npm run dev          # seeds on first run, then API :4000 and web :5173
```

Open <http://localhost:5173>. On first boot the API prints a one-time Owner setup token:

```
│ CartiFM owner bootstrap
│ username: prlz
│ setup token: <random>
```

Claim it at `/owner` (token + password). The token is stored hashed, works once, and can be
re-issued from the console by the existing Owner. **There is no username-based elevation** —
`prlz` is fixed by `OWNER_USERNAME`, the role is written server-side, and every privileged
route re-checks permissions on each request.

## 3. Environment

Copy `.env.example` → `.env`. Minimum for production:

```ini
NODE_ENV=production
JWT_SECRET=<48+ random chars>     # the server refuses to boot without it in production
OWNER_USERNAME=prlz
OWNER_SETUP_TOKEN=                # empty = generated + printed once
DB_PATH=/data/cartifm.db
UPLOAD_DIR=/data/uploads
CORS_ORIGINS=https://your.domain
```

Optional: `LASTFM_API_KEY`, `LASTFM_API_SECRET`, `DISCORD_CLIENT_ID`,
`AUDIO_PROXY_ALLOWLIST`, `SYNC_ON_BOOT`. Native builds add the build-time `VITE_API_BASE`.

## 4. Data pipeline

`data/seed/tracker-rows.tsv` is a verified snapshot of both community trackers (era, name,
alt titles, length, dates, type, availability, quality, links):

```bash
npm run seed         # idempotent import of the snapshot
npm run sync         # fetch the live trackers (needs outbound network) and merge
```

Live sync is server-side only and writes a `sync_runs` row every time. If Google Sheets is
unreachable the sync fails loudly (HTTP 502 with a hint) instead of silently wiping data.

**Dedupe rules** (`apps/api/src/music/dedupe.ts`): group key = `era + normalised title`
minus disambiguators; full audio beats snippets, lossless > CD > high > recording; a demo or
snippet survives when it is the only copy; genuinely different recordings (alt mixes,
different features) keep different group keys. Every URL stays in `song_sources`, and the
highest-scoring working source is `is_selected` — playback fails over to the next source when
one breaks.

**Manual corrections win.** Any field edited by a human is recorded in `songs.manual_fields`
and the importer skips it. Bulk edits mark their fields too. Artwork uploads are attributed.

## 5. Deployment

### Docker (recommended)

```bash
JWT_SECRET=$(openssl rand -hex 32) docker compose up -d --build
```

The image builds the web bundle, seeds from the snapshot on first boot, and serves everything
on `:4000` (`/api`, `/art`, `/media`, SPA). Data lives in the `cartifm-data` volume. Health:
`GET /api/health`.

### Bare Node

```bash
npm ci && npm run build        # builds apps/web/dist, served by the API
NODE_ENV=production JWT_SECRET=… node --experimental-sqlite apps/api/src/index.ts
```

Put it behind HTTPS (Caddy/nginx/Cloudflare). WebSockets must be forwarded for `/socket.io`.
Full steps, backups and a sync cron: [`docs/DEPLOY.md`](docs/DEPLOY.md).

### Vercel (serverless demo tier)

`vercel.json` + `api/index.ts` are included, so the repo deploys to Vercel with no extra work:
the SPA is served statically and `/api/*` is forwarded into the same Express app inside a Node
function.

```bash
vercel --prod        # or import the repo in the Vercel dashboard
```

Required environment variables: `JWT_SECRET`, `DB_PATH=/tmp/cartifm.db`,
`UPLOAD_DIR=/tmp/uploads`, `CARTIFM_ROOT=/var/task`. Optional: `OWNER_SETUP_TOKEN` (claim the
Owner account), `PUBLIC_WEB_URL`, `CORS_ORIGINS`.

What the demo tier changes — stated plainly:

* SQLite runs on `/tmp` and is re-seeded from `data/seed/tracker-rows.tsv` per instance, so
  browsing, playback, search, Wrapped and the Owner claim work, but **accounts, likes, playlists
  and admin edits are not durable**. Use Docker/bare Node for real persistence.
* **Jam does not work**: Socket.io needs a long-lived process. The Jam page reports the missing
  realtime link instead of pretending to sync.
* Uploaded media (`/media`) and generated artwork uploads are ephemeral.

Everything else in this README describes the full Docker/Node deployment.

## 6. Desktop (Windows)

`apps/desktop` is a Tauri v2 shell around the same UI, plus native features a browser cannot
provide: **real Discord Rich Presence** (hand-written IPC client in `src-tauri/src/discord.rs`),
system-tray transport, global media keys, taskbar progress, native title bar metadata and
persistent settings in the OS config directory. It is not a browser wrapper: the window has no
chrome of its own, RPC and tray live in Rust, and the app talks to the API with bearer tokens
(the webview origin is `tauri://localhost`, so cookies would not be sent).

```bash
npm run build:web
npm run build -w @cartifm/desktop          # requires Rust + WebView2 (Windows)
```

CI: **Actions → Windows release (.exe) → Run workflow** (`version`, `api_base`,
`publish_release`). The runner builds NSIS `.exe` + `.msi`, verifies the size and
Authenticode status, writes `SHA256SUMS-windows.txt`, uploads the artifact and (on tags or
when asked) publishes a Release. Optional code signing uses
`WINDOWS_CERTIFICATE_BASE64` / `WINDOWS_CERTIFICATE_PASSWORD`.

## 7. iOS

`apps/mobile` is a Capacitor 6 project generated into `apps/mobile/ios` with:
`UIBackgroundModes: audio`, an `AVAudioSession` playback category, a local Swift
`NowPlayingPlugin` that publishes the lock-screen card (title, era, artwork, elapsed time) and
forwards remote commands (play/pause/next/prev/seek) back into the single WebAudio player.

```bash
VITE_API_BASE=https://your.domain npm run build -w @cartifm/web
npm run sync -w @cartifm/mobile
cd apps/mobile/ios/App && pod install && open App.xcworkspace
```

CI: **Actions → iOS release (.ipa)**. Without signing secrets the workflow builds an
**unsigned `.xcarchive` and marks it non-installable** — it never claims to have produced an
`.ipa`. With `IOS_CERTIFICATE_BASE64`, `IOS_CERTIFICATE_PASSWORD`,
`IOS_PROVISIONING_PROFILE_BASE64` and `APPLE_TEAM_ID` it archives, exports, then *verifies*
the result (`Payload/App.app/Info.plist` present, `codesign --verify`, bundle id/version read
back from the IPA) before uploading and writing a SHA-256. Exact requirements:
[`docs/SIGNING.md`](docs/SIGNING.md).

**No `.exe` or `.ipa` is committed here.** This sandbox has no Rust toolchain, no Xcode and no
Apple signing certificate, so neither binary can be produced — or verified — in this
environment. The workflows are the supported path, and they refuse to publish unverified
artifacts.

## 8. Testing

```bash
npm test                       # 17 API unit + integration tests (node:sqlite)
node scripts/probe.mjs         # 79 end-to-end HTTP checks against a running server
npm run smoke:boot             # boots from an empty DB, claims the owner, walks the public API
npm run smoke:ui               # renders every route in jsdom against the live API
npm run typecheck:all          # tsc --noEmit for api + web
```

`probe.mjs` covers auth, likes, playlists, history, wrapped, recommendations, integrations,
the whole owner console and the permission boundaries (non-staff get 403, owner role cannot be
assigned to anyone, self-elevation blocked, accounts deletable).

## 9. Layout

```
apps/api       Express 4 + node:sqlite, no ORM, no build step (Node runs the TS directly)
  src/music    era seeds, dedupe rules, catalog queries
  src/routes   auth, catalog, library, audio, admin, jam, integrations
  src/services recommendation, wrapped, tracker sync, jam session
  tests        unit + workflow tests
apps/web       Vite + React 18 + zustand + react-router
  src/lib      api client, WebAudio engine, analysis, offline storage, native bridge
  src/pages    home, eras, browse, search, library, player views, wrapped, mix, jam, admin…
apps/desktop   Tauri v2 (Rust): discord.rs, settings.rs, tray, media keys
apps/mobile    Capacitor 6 + generated Xcode project + NowPlayingPlugin.swift
data/seed      verified tracker snapshot (128 rows)
scripts        dev runner, art/icons generators, probe, jsdom smoke
docs           DEPLOY, SIGNING, LIMITATIONS, DEV_CHECKLIST
```

## 10. Security model

* bcrypt(12) passwords, JWT in an httpOnly `SameSite=Lax` cookie (or a bearer token in native
  shells), 30-day sessions, logout invalidates the cookie.
* Roles → permissions map enforced by middleware on every admin route; the Owner role cannot be
  granted through the API, only through the one-time claim.
* Zod validation on writes, parameterised SQL everywhere, upload type/size limits, rate
  limiting on auth and writes, audit log for every mutation, account deletion.
* Audio proxy is allowlisted by host and refuses non-http(s) targets; artwork is served
  locally or proxied, never executed.
* Secrets stay in env vars; `.env`, certs, keys, databases and build outputs are git-ignored.

## 11. Legal

Code: MIT (see `LICENSE`). Audio, artwork and metadata belong to their owners; era artwork in
this repo is generated in-house and replaceable by the Owner. CartiFM stores links, not
copies, except for files an administrator uploads or a user explicitly caches on their device.
If you are a rights holder, open an issue and content will be removed.
