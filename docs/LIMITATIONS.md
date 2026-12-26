# Limitations and known gaps

Written to be checked against reality, not marketing. Everything here was verified in this
build; anything that works is listed in the README table instead.

## Distribution

* **Windows `.exe`: built, unsigned.** `windows-release.yml` produced a real
  `CartiFM_0.5.0_x64-setup.exe` (1.46 MB, SHA-256 `e23cfbc2…975e9e`, Authenticode `NotSigned`)
  and `v0.5.1` adds the first-run server picker. It is not code-signed, so SmartScreen asks for
  "More info → Run anyway". Signing needs `WINDOWS_CERTIFICATE_BASE64` +
  `WINDOWS_CERTIFICATE_PASSWORD`, which require a purchased certificate.
* **iOS: an unsigned `.ipa` is produced; it still has to be signed with your Apple ID.**
  `ios-release.yml` packages `CartiFM_<version>_UNSIGNED.ipa` — a genuine IPA container
  (`Payload/App.app`, `Info.plist` verified, stale `_CodeSignature` and
  `embedded.mobileprovision` stripped, SHA-256 written) next to the `.xcarchive`. iOS refuses to
  install it until it is re-signed for a device, which Sideloadly/AltStore do with a free Apple ID
  and no Mac (7-day certificate). No Apple Developer certificate, provisioning profile or team id
  exists in this project, so a *signed* `.ipa` — the only kind that installs straight from a file
  — cannot be produced here. Verified as built (run 51993315674): 908,522 bytes,
  `fm.carti.ios 0.5.2`, SHA-256 `0c466839…22b13b`, 72 Payload entries, `signed: no`.
* The desktop client needs a reachable API origin (`VITE_API_BASE` at build time, overridable at
  runtime from the first-run gate and Account → Server). It does not embed a Node runtime or a
  local database.
* **Hosted Vercel deployment is a demo tier.** SQLite lives on `/tmp` and is re-seeded per
  instance, so accounts, likes, playlists and admin edits are not durable; Socket.io (Jam) does
  not work on a serverless function and the Jam page says so. Use Docker for a real instance.
* **Deployment protection is off; the demo tier has no durable storage.** Anyone can open the
  hosted URL and sign up, and `GET /api/health` answers anonymously. But the function's SQLite file
  lives on `/tmp`, so a recycled instance re-seeds the catalog and loses accounts, likes,
  playlists and admin edits. Signups are therefore "real while the instance lives", not permanent
  accounts. Docker/bare Node is the only topology with durable data.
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
