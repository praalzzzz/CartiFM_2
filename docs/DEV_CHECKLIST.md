# Development checklist

Use this before calling any change "done". It mirrors the rules this project is built under.

## Every change

- [ ] `npm run typecheck:all` — zero TypeScript errors (API and web).
- [ ] `npm test` — 17/17 API tests pass (`node:sqlite` must be available).
- [ ] `node scripts/probe.mjs` against a dev server — all checks pass, including the
      403 permission boundaries.
- [ ] `npm run smoke:ui` — every route renders with no runtime errors.
- [ ] `npm run build -w @cartifm/web` — production bundle builds.
- [ ] `npm run build:serverless` — the Vercel bundle builds, reports the seed snapshot size, and
      `node api/_bundle.mjs`-adjacent smoke (`CARTIFM_NO_LISTEN=1`) still exports `app`.
- [ ] Any change touching `apps/web/src/styles.css` is measured, not eyeballed:
      `BASE_URL=… node scripts/checks/mobile-layout.mjs` (or dispatch **Mobile layout**).
- [ ] Click through the feature you changed: no dead buttons, no controls that silently no-op.
- [ ] Check the browser console and the server log for new warnings/errors.

## Data rules

- [ ] No invented songs, URLs, dates, qualities or lyrics. Unknown values stay `null`/"Unknown".
- [ ] New imports go through `importRecords` so dedupe, source scoring and `manual_fields` apply.
- [ ] Never overwrite a field listed in `songs.manual_fields`; mark fields you edit by hand.
- [ ] Every audio URL is preserved in `song_sources`; selection is `is_selected`, not deletion.
- [ ] Removals are tombstones (`status='removed'`), never `DELETE` on catalog rows.
- [ ] Artwork uploaded by the Owner records attribution + source.

## Audio rules

- [ ] Every control in the player/equalizer actually changes the WebAudio graph (verify by ear
      and in `getFrequencyData`), not just local state.
- [ ] Master chain ends with a limiter — no clipping at volume 1.0 with bass boost + preamp.
- [ ] Playback survives route changes, reloads (session restore) and the full-screen toggle.
- [ ] Media Session metadata + handlers stay in sync with the store.

## Security rules

- [ ] New admin routes use `requirePermission(…)`/`requireOwner`, never a client-side check.
- [ ] No secrets, certificates, database files, `.env` files or build artifacts committed.
- [ ] User input validated with zod; SQL parameterised.
- [ ] The Owner role cannot be granted through any endpoint.
- [ ] Audit the new mutation (`audit({…})`) and add undo support if it is destructive.

## Honesty rules

- [ ] If something is not implemented, say so in the UI and in `docs/LIMITATIONS.md`.
- [ ] Never claim a binary exists (`.exe`, `.ipa`, `.apk`) unless it was built and verified.
- [ ] Never claim data is not stored when caches/downloads store it.
- [ ] Document any third-party dependency that needs credentials.

## Deployment rules

- [ ] `GET /api/health` from an anonymous client returns 200 on the deployed origin.
- [ ] `BASE_URL=https://… node scripts/e2e/live-check.mjs` passes (CI: **Probe deployment**).
- [ ] `GET /api/_diag?format=text` shows `boot ok`, the seed source and the owner wiring.
- [ ] `GET /api/auth/owner/status` shows `claimed:true` and, for the bootstrap flow,
      `bootstrapPasswordVerified:true` — that is the only honest way to say "the owner can log in"
      without moving the password around.
- [ ] Nothing writable is assumed under the deployment root: `/var/task` is read-only, so the seed
      is embedded and `DB_PATH`/`UPLOAD_DIR` point at `/tmp`.

## Release

- [ ] Bump the version in `package.json`, `apps/desktop/src-tauri/{Cargo.toml,tauri.conf.json}`
      and the Xcode project.
- [ ] Update the README status table and `docs/LIMITATIONS.md`.
- [ ] Tag `v<version>`; confirm both release workflows verify and attach `SHA256SUMS-*.txt`.
- [ ] Never publish a failed, unsigned or unverified artifact as stable.
