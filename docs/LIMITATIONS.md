# Limitations and known gaps

Written to be checked against reality, not marketing. Everything here was verified in this
build; anything that works is listed in the README table instead.

## Distribution

* **No `.exe` in this repository.** This sandbox has no Rust toolchain and no Windows runner, so
  the Tauri installer has never been compiled here. `windows-release.yml` builds it on
  `windows-latest`; the first real build happens on GitHub Actions.
* **No `.ipa` in this repository.** No macOS, no Xcode, no Apple certificate. `ios-release.yml`
  produces an unsigned `xcarchive` unless the signing secrets are present, and says so.
* The desktop client needs a reachable API origin (`VITE_API_BASE` at build time). It does not
  embed a Node runtime or a local database.
* PWA install works (manifest + service worker), but iOS Safari gives PWAs a smaller storage
  quota than the native build and can evict the offline cache under pressure.

## Data

* The catalog comes from two community trackers. Their content is only as accurate as they are;
  CartiFM does not independently verify every date or quality claim.
* Live sync requires the server to reach Google Sheets. Where that is blocked, use
  **Console → Settings → Import tracker CSV** with an exported sheet, or the shipped snapshot.
* `data/seed/tracker-rows.tsv` is a point-in-time snapshot (128 rows). It is a starting point,
  not a live mirror.
* Era descriptions, years and the "hidden gems"/"underrated" heuristics are editorial: they are
  hand-written text plus scoring rules in `apps/api/src/services/recommend.ts`.
* Artwork is generated in-house (deterministic per era, `scripts/generate-era-art.mjs`).
  Community artwork must be uploaded by the Owner with attribution — no third-party art is
  redistributed here.

## Audio

* CartiFM proxies and streams third-party URLs; it does not host the archive. Broken links are
  detected on playback and failed over to the next source, but a host going down can still take
  tracks with it.
* There is no server-side transcoding (no ffmpeg in this environment): quality tags describe what
  the tracker reports, not a measured bitrate.
* BPM/beat detection runs in the browser on decoded PCM (`lib/analysis.ts`). It is accurate
  enough to align an 8-bar crossfade, not a studio beatgrid; tracks shorter than ~10 s return no
  BPM.
* "Gapless" preloads and schedules the next track through one AudioContext, which removes the
  HTML5 gap in practice — it is not sample-exact gapless like a native decoder.
* Offline copies are stored in the browser Cache API and are explicitly listed. Nothing claims
  audio is never stored: the Downloads page shows every cached byte.

## Integrations

* **Last.fm** — real scrobbling, but it needs `LASTFM_API_KEY`/`SECRET` on the server and a user
  session key in the account settings. Without them the UI shows "server key missing".
* **ListenBrainz** — needs a personal user token. Submissions are one-per-play.
* **Discord Rich Presence** — implemented in the desktop shell over the local IPC socket. It
  requires the Discord desktop client to be running and `DISCORD_CLIENT_ID` configured; the
  browser build cannot do RPC at all and shows that.
* **Spotify** — playlist creation needs an approved OAuth app for every user; the implementation
  is CSV export (Soundiiz/TuneMyMusic/Spotify local files), which is fully functional.
  Local-file CSV cannot move audio files into Spotify.
* **MusicBrainz** — read-only lookup proxy with the required user agent. It is a cross-reference
  tool, not a metadata source of truth.

## Lyrics

* Only from the trackers or entered by the Owner. There is no transcription, no scraping and no
  generation. A song without lyrics says so.

## Accounts and moderation

* Roles are enforced server-side, but there is no email verification or password reset email
  flow — the Owner resets passwords from the console. Add SMTP before opening signups publicly.
* Rate limiting is in-process (per IP, token bucket). Behind a reverse proxy make sure
  `trust proxy` sees the real client IP if you need per-user fairness at scale.
* The audit log is append-only and undo covers song edits/removals, bulk edits, merges, sources,
  role changes and announcements. Renaming an era or deleting an album cannot be undone yet.

## Jam

* Sessions are in-memory on the Node process: they survive page reloads but not server restarts,
  and they are per-instance (no Redis adapter yet).
* Sync compensates for measured round-trip time; clients with a badly drifting clock (hundreds of
  ms) can still be off by that amount.

## Scale

* SQLite + single process. Comfortable for thousands of users on one host; horizontal scaling,
  read replicas and background workers need a Postgres/Redis migration that is not implemented.
* Search is `LIKE`-based with pagination, not full-text. Fine for a ~100-record catalog, and
  `querySongs` is the single place to swap in FTS5 later.

## Environment used for this build

Node 22.22, Linux, no Rust, no ffmpeg, no Xcode, no signing certificates, outbound network
limited to a few hosts. That is why the native binaries are produced by CI rather than here.
