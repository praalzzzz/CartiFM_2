# Release signing

Nothing in this repository is signed, and no `.exe` or `.ipa` is committed. Both release
workflows verify what they build and refuse to publish artifacts that fail verification.

## Windows (`.exe`)

Unsigned installers work but trigger SmartScreen ("Windows protected your PC" → More info →
Run anyway). To sign:

1. Buy an OV/EV code-signing certificate (EV avoids most SmartScreen warnings immediately).
2. Export it as `.pfx` with a password.
3. Base64 it and add GitHub secrets:

```bash
base64 -w0 cartifm.pfx            # → WINDOWS_CERTIFICATE_BASE64
                                  # → WINDOWS_CERTIFICATE_PASSWORD (the .pfx password)
```

`windows-release.yml` imports the certificate into `Cert:\CurrentUser\My` before
`tauri build`, and the verification step prints the resulting Authenticode status into the
Release notes. Tauri picks up the certificate automatically on Windows.

Updater signatures (separate from Authenticode) use `TAURI_SIGNING_PRIVATE_KEY` +
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if you enable `plugins.updater` later.

## iOS (`.ipa`)

An `.ipa` can only be produced on macOS with an Apple Developer account. The workflow needs:

| Secret | What it is | How to get it |
| --- | --- | --- |
| `IOS_CERTIFICATE_BASE64` | `Apple Distribution` certificate exported as `.p12`, base64'd | Keychain Access → export, or App Store Connect API |
| `IOS_CERTIFICATE_PASSWORD` | password set on that `.p12` | you choose it at export |
| `IOS_PROVISIONING_PROFILE_BASE64` | `.mobileprovision` matching the bundle id `fm.carti.ios` | developer.apple.com → Profiles |
| `APPLE_TEAM_ID` | 10-character team identifier | developer.apple.com → Membership |
| `KEYCHAIN_PASSWORD` | any temporary password for the CI keychain | optional |

```bash
base64 -w0 Certificates.p12       > cert.b64      # → IOS_CERTIFICATE_BASE64
base64 -w0 CartiFM.mobileprovision > profile.b64  # → IOS_PROVISIONING_PROFILE_BASE64
```

The profile must include the bundle id **`fm.carti.ios`** (change
`apps/mobile/capacitor.config.ts` + the Xcode target if you rename it) and, for
`ad-hoc`/`development` exports, the UDIDs of the devices you install on. `app-store-connect`
exports upload-ready builds for TestFlight.

### What the workflow verifies

* the archive exists and `xcodebuild -exportArchive` produced an `.ipa`
* the file is larger than 500 KB (a renamed zip or stub is rejected)
* `Payload/App.app/Info.plist` is inside the archive
* `CFBundleIdentifier` and `CFBundleShortVersionString` read back from the IPA
* `codesign -dv` reports an `Authority=` line and `codesign --verify --deep --strict` passes
* a `SHA256SUMS-ios.txt` is written next to the artifact

If the secrets are missing the job builds an **unsigned `.xcarchive`**, names it
`…_UNSIGNED_noninstallable.xcarchive.zip`, writes a warning to the job summary, and skips the
Release step. That archive cannot be installed on a device — it exists so the build itself is
verifiable without pretending a signed app exists.

### Installing a signed build

* **TestFlight** — upload the `app-store-connect` export with `xcrun altool`/Transporter.
* **Ad-hoc** — drag the `.ipa` onto the device in Finder/Apple Configurator, or use
  `xcrun devicectl device install app`. The device UDID must be in the profile.
* **Enterprise** — host the `.ipa` + manifest.plist on HTTPS and open the itms-services link.

## Versioning

Semantic versions live in `package.json`, `apps/desktop/src-tauri/tauri.conf.json`,
`apps/desktop/src-tauri/Cargo.toml` and the Xcode project. Both workflows accept a `version`
input, stamp the relevant files, tag the release `v<version>` and attach
`SHA256SUMS-*.txt`. Do not publish a failed or unsigned build as a stable release.

## Verified runner behaviour (2026-12-26)

* `ios-release.yml` runs on `macos-latest`; the `macos-14` label resolves to a runner
  configuration this plan does not enable (`macos-14-arm64-us-default` → "not supported").
* Capacitor sync is `cd apps/mobile && npx cap sync ios` — the CLI has no `--project` flag and
  resolves `capacitor.config.ts` from the working directory.
* An unsigned dispatch finishes green in ~1 m 40 s and uploads `cartifm-ios-<version>`
  (`.xcarchive`, ~5 MB). It never publishes a Release, because only signed, verified builds do.
* A signed dispatch additionally imports the `.p12` + profile into a temporary keychain,
  archives with `CODE_SIGN_STYLE=Manual`, exports with the chosen method, then verifies
  `Payload/App.app/Info.plist`, `codesign --verify` and the bundle id/version before writing
  `SHA256SUMS-ios.txt`.
