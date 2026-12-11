# Engineering

Stack, testing strategy, CI and releases.

## Stack

- **Tauri 2** shell, deliberately thin: forward IPC to the core, own folder
  consent, serve the asset protocol.
- **React + shadcn/ui + Tailwind** frontend.
- **Swift core** (`core/`, SwiftPM, no Xcode IDE) — a static library the
  crate's build script compiles and links into the app, called over a small C
  ABI with a method name and JSON params. It owns everything that touches
  pixels or metadata: scanning, `CIRAWFilter` rendering, thumbnails, XMP,
  FSEvents, file actions.
  The same code runs on macOS and iPadOS, except exiftool, FSEvents and zip,
  which are macOS-only.
- **exiftool** for XMP writes on macOS, bundled into the app: into a DNG,
  JPEG or PNG, and into a sidecar that already exists. The native text writer
  starts every other sidecar, and does every write on iPadOS. It seeds the
  sidecar with the rating and edit the file carried, including an in-camera
  star the camera wrote as XMP. Fujifilm does not, and macOS 15 does not read
  the one inside a CR3. A raw other than a DNG gets Lightroom's
  `DSC0001.xmp`; anything else keeps its extension
  (`DSC0001.HEIC.photopipe.xmp`), and from then on the Mac uses it too.
- **Masks** are all cut by one model, Vision's tap to segment
  (`GenerateIterativeSegmentationRequest`), because it draws the best
  outline. It has to be told where to look, so a chip asks an older Vision
  model first. Subject takes the foreground instances and clicks for itself:
  the deepest spot of that mask, then the deepest spot the answer still
  misses, until little is missed or eight clicks are spent. People takes the
  person segmentation inside each detected body's box as a scribble, one
  answer a person, since a box or a point drops a dancer when two overlap;
  what the person segmentation has outside every box goes in as one more
  scribble, and the answers are joined. Background is Subject inverted. A
  click mask replays its stored points. The edit carries each mask's
  definition and sliders as one JSON value in `photopipe:Masks`, a namespace
  exiftool only writes because the core starts it with a config that
  declares it. The matte is a PNG in the rebuildable cache, one per photo
  and source, and per list of clicks for a click mask, found on the unedited
  photo so every edit of it shares one, on a copy brightened toward middle
  grey, by at most four stops, because the models miss edges on a dark
  frame. Cuts run one at a time and look in the cache first, so a render
  and a mask row that want the same matte cut it once. Mattes and renders
  are keyed by a stamp of the photo's pixels, and a write of our own into a
  file that embeds its XMP carries the old stamp over to the new mtime and
  size, for the session, so a slider release does not cut every matte
  again. A mask that is hidden or has no adjustment draws nothing and is
  left out of the render's key. Before the loupe renders a photo with
  masks, the core asks whether the model is there, starts the fetch if not
  and waits a second for it at most, since a new process calls a model on
  disk missing until one request has fetched it. Without the model, or when
  the cut throws, `render` answers the photo without masks and
  `unmasked: true`; the export calls the model itself and throws. Every
  click is a pass of the model, so a mask takes 16 and a
  sidecar's mask with more stays unread. The request only exists in the 27
  SDK, so the call sits behind `#if compiler(>=6.4)` and `#available`: an
  older toolchain or system gets a core without masks, `models` answers
  zero clicks for `findRegion`, the UI drops the Masks group, and every mask in a sidecar is
  an unread entry. The index rebuilds its file rows when the core gains or
  loses masking, since the same sidecar reads differently on each. The hover
  preview goes through `maskAt`, which answers with the overlay as bytes and
  never touches the cache. The reader keeps every entry it cannot decode, and a
  mask with a key it does not know, as raw JSON, and the writer puts them
  back behind the masks the file had before them, since masks render in
  order: an older build must never delete or move a newer build's mask.
  Whether an entry is read depends on that entry alone, never on its
  neighbours: the writer works the unread ones out again from the file, so a
  mask that turned readable when another was deleted would be in neither the
  edit nor the kept entries, and the save would drop it.
- **Downloaded models** come from a catalog compiled into the app
  (`ModelCatalog.swift`): every file's URL, path inside the Core ML package,
  SHA-256 and size. An id names one set of bytes for good, so a rebuilt model
  gets a new id. The store downloads only when asked, checks each file's hash
  before anything reads it, compiles the package on the Mac and renames the
  folder into `Application Support/Photopipe/models/<id>-<digest>/` in one
  step, so a folder is either complete or absent. The files live as a
  prerelease `model-<id>` of this repo, never marked latest, because the
  updater reads `releases/latest`. `scripts/models/build-lama.sh` rebuilds
  Big-LaMa from the pinned upstream checkpoint; its weights come out
  byte-identical, its manifest does not.
- **Formats** come from ImageIO at runtime: every extension whose type it
  reads and calls a camera raw, plus JPEG, PNG, TIFF, HEIC/HEIF, AVIF, JPEG XL
  and WebP. A camera a new OS learns needs no release.

```
photopipe/
├── apps/desktop/       Tauri app for macOS and iPadOS (src/ React, src-tauri/ Rust, e2e/ Playwright)
├── apps/web/           photopipe.net, a static Next.js export in a Caddy image
├── packages/ui/        shadcn components and tokens shared by both apps
├── tooling/            shared tsconfig
├── core/               Swift package: the core, linked into the app
├── scripts/            vendor exiftool, sign, smoke test, release
├── fastlane/           App Store metadata and upload lanes
├── fixtures/           XMP sidecars, curve samples, raw fetch script
├── docs/               this, design.md, screenshots
└── brand/              logo and icon source
```

### Why native

The reason this app is native at all is interactive exposure while culling.
The Phase 0 spike measured it on a 33MP Sony ARW:

| Measurement                             | Result                     |
| --------------------------------------- | -------------------------- |
| Cold `CIRAWFilter` init                 | 122 ms                     |
| Cold first render, loupe 2000px         | 2317 ms                    |
| **Warm re-render, loupe 2000px**        | **32 ms median** (~31 fps) |
| Warm re-render, draft `scaleFactor 0.5` | 5.4 ms median              |

Warm scrubbing is comfortably interactive, and the cold first render is why
the loupe shows the thumbnail immediately and prefetches neighbours.

### Protocol

A method name and JSON params in, the result as JSON or the error as
`code: message` out, in-process. Rust hands Swift a request with a callback
and waits on a blocking thread until it fires, exactly once, or for 10 s
(120 s for `setRoot` and `rescan`) and fails the request. A timed-out request keeps running
and its late answer is dropped; a walk that finishes after a newer `setRoot`
does not install its root. Renders, thumbnails and mask requests go through newest-first
lanes, `setRoot` and `rescan` get a thread of their own so a walk of a hung
volume cannot hold a slot, and everything else runs on a bounded queue. Quitting waits up to
three seconds for running work and then exits regardless; an exit hook stops
exiftool, which would otherwise outlive the app.

There is no process boundary, so a crash in the core is a crash of the app.
A fuzz pass of 422 corrupt and adversarial files through every entry point
found one: `CIImage(contentsOf:)` segfaults on a JPEG whose header claims a
huge frame. Non-raw images load through a `CGImageSource` for that reason.

## Testing

| Layer      | Runner                    | Covers                                                                                                              |
| ---------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Swift core | `swift test`              | scanning, stage/lineage, XMP round-trips verified against a real exiftool, renderer, file actions, path containment |
| Rust shell | `cargo test`              | bookmarks, remembered roots, a round trip through the linked core                                                   |
| React      | Vitest                    | selection, browser views, stepper, keyboard                                                                         |
| App        | Playwright                | full flows against a mocked core                                                                                    |
| Bundle     | `scripts/smoke-bundle.sh` | a built `.app` is self-contained                                                                                    |

`tauri-driver` does not support macOS — WKWebView exposes no WebDriver
endpoint — so Playwright drives the React app in a browser with the IPC layer
mocked, and the native half is covered by the Swift suite and a round trip
through the linked core.
Together they cover the whole app, cut at the protocol seam.

The bundle smoke test is the one that catches shipping failures: every other
suite runs from a checkout, where exiftool is findable through dev paths. It
checks that the app binary links only what the OS ships, with the Swift
runtime found through `/usr/lib/swift`, then starts that binary with `--core`,
which answers JSON request lines on stdin without starting the app, under
`PATH=/usr/bin:/bin` and no overrides. Opening a library and writing a rating
proves the release binary loads, its core answers, and it finds the bundled
exiftool. The App Store flavour skips the drive: a store-signed binary only
launches from the store. Both flavours check that masking is compiled in,
which an Xcode 26 build drops without a failing test.

## CI

Two jobs. `quick` on Ubuntu does lint, typecheck, Vitest and Playwright.
`native` on the `xcode-27` image does swift-format, `swift test`, clippy for
macOS and the iPad simulator, a simulator build of the iPad app, `cargo test`,
then builds a real `.app` and smoke tests it. Caches: pnpm, cargo, SwiftPM,
raw fixtures, vendored exiftool.

On a pull request a test suite runs only when the change can reach it.
`scripts/ci-tests-in-reach.sh` names the paths that cannot reach `swift test`
(the apps, the JS packages, docs) and the ones that cannot reach Vitest and
Playwright (the core, the Rust shell, the website, docs). A change to anything
it does not name runs both, and so does every push to main. Lint, typecheck,
clippy, `cargo test` and the builds always run.

CI and every release job use the `xcode-27` image's default Xcode, so the
shipped apps link the 27 SDKs and carry masking. The core needs Xcode 26 or
later to build: it relies on Core Image types being Sendable.

Real raw fixtures, two Sony bodies and one per other major raw format, are
fetched by `fixtures/fetch.sh` (CC0, from raw.pixls.us) rather than committed
— they are 5–75 MB each.

## Releasing

Requirements: **macOS 15, Apple Silicon.** The OS floors must agree: the
bundle's `minimumSystemVersion`, the Swift package's platforms, and the
`SwiftLinker` versions in `build.rs`, plus for iPadOS 18 `tauri.ios.conf.json`
and `gen/apple/project.yml`. If the bundle allows an older OS than the core
was built for, the app installs and then fails to launch there.

`tauri-build` resolves `bundle.resources` at compile time, so a missing
exiftool fails `cargo clippy` and `cargo test`, not just the bundle. On a fresh clone run
`./scripts/fetch-exiftool.sh` once; the bundle build runs it automatically.

```bash
pnpm release            # patch
pnpm release minor
pnpm release 1.0.0
pnpm release --dry-run  # print the plan
```

The script bumps the version in `tauri.conf.json`, `Cargo.toml`, `Cargo.lock`
and the iOS project (`gen/apple/desktop_iOS/Info.plist`,
`gen/apple/project.yml`), refreshes the README screenshots from the live UI,
and opens an auto-merging PR. When it lands on main, the Release workflow
notices the version has no tag and:

1. tags the merge commit
2. builds the app
3. signs the app. exiftool needs no signature: it is a Perl script, not a
   Mach-O, and the app's seal covers it.
4. notarizes, staples, and builds the DMG _from the stapled app_
5. signs and notarizes the DMG in its own right
6. tars the stapled app, signs it with the minisign key and writes
   `latest.json` — the feed the in-app updater reads
7. publishes the DMG, `photopipe-<version>.zip`, the tarball and `latest.json`
8. dispatches to `RaphaelMitas/homebrew-tap` to bump the cask

Secrets: `APPLE_CERTIFICATE` (base64 .p12), `APPLE_CERTIFICATE_PASSWORD`,
`APPLE_ID`, `APPLE_PASSWORD` (app-specific), `APPLE_TEAM_ID`,
`TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` and
`TAP_DISPATCH_TOKEN`. The tap step is guarded, so a release succeeds without
the last one.

The App Store build ships as `net.photopipe.app`, a platform-neutral id an iOS
app can share one store record with; the DMG stays `net.photopipe.desktop`, so
the two keep separate preferences and a switcher picks their folder once more.
It is a second job, `mas`, that runs alongside the DMG release and needs six
more secrets, seven with the iPad: `MAS_CERTIFICATE` (base64 .p12 holding
both an Apple Distribution and a Mac Installer Distribution identity),
`MAS_CERTIFICATE_PASSWORD`, `MAS_PROVISIONING_PROFILE` (base64 Mac App Store
profile), `IOS_PROVISIONING_PROFILE` (base64 iOS App Store profile, for the
`ipad` job), `APP_STORE_CONNECT_KEY_ID`, `APP_STORE_CONNECT_ISSUER_ID` and
`APP_STORE_CONNECT_KEY` (the .p8 contents). Make the two certificates from
separate signing requests: when they share a private key, Keychain Access
says "Export 2 items" and writes one, and the pair has to be merged with
`openssl pkcs12 -export` instead. Without `MAS_CERTIFICATE` the job
is skipped and the release still succeeds. The job builds

```bash
pnpm --filter desktop tauri build --bundles app --config src-tauri/mas.conf.json -- --no-default-features
```

which compiles the `updater` cargo feature out and merges `mas.conf.json`
over `tauri.conf.json`: `plugins.updater` set to `null` removes the feed (the
merge is RFC 7396). The updater and restart permissions are granted at
runtime behind the same cargo feature, because `tauri-build` validates every
file under `capabilities/` against the plugins compiled in. Signing is by hand as for the
DMG, with `entitlements.mas.plist`, then `productbuild` wraps it in a signed
pkg. `scripts/smoke-bundle.sh --mas` checks the entitlements, the missing
updater and the pkg rules the store enforces. Every release then goes all the way to review through fastlane
(pinned by `Gemfile.lock`), so `pnpm release` needs no visit to App Store
Connect. The macOS job uploads the pkg. A second job, `mas-review`, on a Linux
runner because it mostly waits for Apple to process the upload, sends the
listing (text from `fastlane/metadata/en-US`, screenshots from the
`store-screenshots` job, see Screenshots below), attaches the build and
submits it for review with automatic release.
What's New is written per release and platform by `scripts/whats-new.sh`:
the `feat:` and `fix:` subjects since the previous `v*` tag that touch
`apps/desktop` or `core`, minus those naming only the other platform. A commit
subject is a line in the store, and a change for one platform names it.
A release whose subjects read badly in the store gets
`fastlane/whats-new/<tag>-<platform>.txt` instead, which the script prints as is.

The iPad shares the record. The `ipad` job builds it unsigned and with no
secrets first, then signed with `MAS_CERTIFICATE`'s Apple Distribution
identity and `IOS_PROVISIONING_PROFILE`. Its build number goes in through
`bundle.iOS.bundleVersion`, since `--build-number` appends a fourth component
the store refuses. `ipad-review` submits it with
`fastlane/ipad/description.txt` and the iPad screenshots. Both review jobs
share `.github/actions/store-review`, which
refuses to submit while the listing still says TODO or one of its URLs does
not load; the build is in TestFlight by then, so nothing is lost. A version
already waiting for review is pulled first, because Apple freezes it. The
store build number is the workflow run number, not the semver, because App
Store Connect refuses a number it has seen and a retry ships the same version.
`gh workflow run release.yml -f submit_to_app_store=true` redoes only the
store half from the tagged commit and leaves the DMG release untouched; `-f
platform=mac` or `-f platform=ipad` keeps the other store's version in review.
What the API cannot set stays a one-time job in App Store Connect: price, age
rating, the privacy questionnaire and the review contact, which every
platform's version needs before its first submission: deliver crashes with "No
data" on a version without one, and it stays out of the repo because the repo
is public.

The Rust shell owns sandbox consent: it shows the
folder panel, mints a security-scoped bookmark from the grant, keeps it in
`NSUserDefaults` and starts access. Access is never stopped for the life of
the process, because a scope stopped would vanish from under a running
export. On iOS a folder in the app's own container, where the default library
lives, needs no grant, so the shell accepts it without a scope.
Before every listing the shell re-checks each folder, so an ejected drive
shows as unplugged and a renamed folder follows its bookmark. The old
localStorage root migrates into the list on first launch; the old recent
roots are dropped, the shell keeps its own five.
`bundle.macOS.entitlements` in `mas.conf.json` only matters for a local
signed build; the release job signs by hand with the same file. exiftool,
spawned through `/usr/bin/perl` from `Contents/Resources`, inherits the app's
sandbox. Nothing under `Contents/MacOS` may be unsigned, which is why
exiftool's Perl tree stays under `Resources`. A save panel grants one path,
so the zip export builds its archive in the destination volume's item
replacement directory and renames it into place rather than writing a
sibling beside the destination.

Retry a failed release with `gh workflow run release.yml`. If the tag was
already created, the retry checks out **that tag** and rebuilds it, rather
than whatever main has become: shipping different code under a version
someone may already have installed would be worse than the original failure.
Tags are never forced, so a released version always means one commit.
Tags cut while the core was a separate binary (v1.1.1 and earlier) need their
own workflow to sign it: retry or resubmit those with `--ref <tag>`.

### iPad

`pnpm dev:ios "<simulator name>"` runs the same React app and core on an iPad
simulator, and without a name asks which one. `tauri.ios.conf.json` gives it the store id
`net.photopipe.app` and leaves exiftool out; the Xcode project in
`src-tauri/gen/apple` is generated by `tauri ios init`, committed, and limited
to iPad. Library and export folders are picked in place by a Swift document
picker in the core's C ABI, because the dialog plugin cannot pick a folder on
iOS. A launch with no saved library opens the app's own Documents folder,
which Files lists as On My iPad > Photopipe; opening it while it holds no
project creates a project named Photos and starts in it. Import offers Files
or Photos, since a card reader shows up only in Files and an iPad import from
the camera lands only in Photos. Files are picked in place by the same picker,
because the dialog plugin offers the Photos library for image filters and
copies whatever it picks into the app's caches. Photos lends a file only for a
callback, so each pick is copied into the temporary folder, the raw when there
is one, and anything the library cannot open is written as a JPEG. Nothing
watches the folder, so the library is walked again when a shoot opens, when
the app comes back to the front, after an export or import, and from the
refresh button. The webview is pinned to the safe area, since the layout
assumes nothing covers it.
`desktop_iOS/PrivacyInfo.xcprivacy` declares the required-reason APIs the
binary touches (user defaults, file timestamps, boot time), without which App
Store Connect refuses an iOS upload. CI runs clippy
for the simulator and builds the simulator app, which is the only step that
links the core into it. Not there yet: watching the folder for changes, zip
export (hidden through the `features` command), ratings in exported JPEGs,
Reveal (hidden through `features`; the opener plugin's reveal-in-folder is
desktop-only), and aesthetic scoring, which fails in the simulator.

### Updates

The app checks
`https://github.com/RaphaelMitas/photopipe/releases/latest/download/latest.json`
on launch and offers what it finds; `tauri-plugin-updater` verifies the
minisign signature before it replaces the bundle, so the endpoint is not
trusted with code. The public half lives in `tauri.conf.json`; the private
half exists only as a repo secret and a backup. **Lose it and installed apps
can never be updated again** — a new key means everyone reinstalls by hand.

`bundle.createUpdaterArtifacts` is deliberately off. It would tar the app
during `tauri build`, which here happens before the signing and notarization,
and would demand the signing key from every local and CI bundle build. The
release workflow tars the _stapled_ app instead, with `--no-mac-metadata`:
AppleDouble `._` sidecars would end up inside the extracted bundle and break
its seal, while the ticket and `_CodeSignature` are ordinary files that
survive a plain tar.

Signing by hand also skips the mismatch check the CLI would do, so the step
compares the minisign key id in the signature against the one in the shipped
`pubkey`. Without it a rotated or mistyped key publishes a release that every
installed app rejects in silence.

The cask in `RaphaelMitas/homebrew-tap` needs `auto_updates true`, or
`brew upgrade` will reinstall over an app that has already updated itself.

### Screenshots

`pnpm store-screenshots` builds the App Store set from the real UI against
the e2e mock, so the listing cannot show an app that no longer exists. It runs
the mock in `?store` mode, which swaps the drawn library for real photos from
`apps/desktop/e2e/store`, captures the UI for the Mac (2880x1800) and the
13-inch iPad (2732x2048, through `?ipad`), and frames each capture with a
headline and photos (`e2e/store/frames.ts`). It writes to
`apps/desktop/store-screenshots`, which is not committed: every release builds
the set fresh on a macOS runner, because the frames are set in the system
font, and both review jobs upload it. CI runs it too, so a UI change that
breaks a capture fails the PR rather than the release.

The same run writes the two creative assets iPadOS shows on the product page,
the header (3840x1646) and the search result (3840x2560), to
`store-screenshots/creative`. fastlane can't upload those, so they go into App
Store Connect's Asset Library by hand, from the release's `store-screenshots`
artifact. Apple reviews them on their own, and they can replace the live ones
without a new version.

The README and the landing page show the same Mac frames. `pnpm screenshots`
writes them to `docs/screenshots/*.jpg`, named after what each one shows, and
those are committed. Run it on a Mac, for the same system font; the release
script does.

The photos are the maker's own and not under the MIT licence (see
`e2e/store/LICENSE.md`). Only the ones a screenshot shows are committed, as
small previews; the RAW originals stay out of git. The edited photos in
`e2e/store/renders` come from Photopipe's renderer, with the edits listed in
`renders.json`, at 2880 pixels unless an entry sets `maxPixel`. After changing
an edit or the renderer, regenerate them from the originals with
`PHOTOPIPE_STORE_ORIGINALS=<folder> swift test --filter storeRenders` in
`core/`.

## Still to do

- **Permissions.** A library under Documents, Desktop or Downloads is gated by
  TCC; the app needs usage-description strings and a first-run failure that
  explains itself.
- **Perf and memory** against a synthetic 10,000-photo library, plus
  render-cache growth over a long session.
- **Error surfacing** for the failures a user can hit: missing exiftool,
  permission denied.
