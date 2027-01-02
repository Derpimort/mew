# Releases

How MEW ships, and how a release entry becomes a GitHub Release.

## Two surfaces, one set of notes

- **Desktop** (the Tauri shell in `desktop/`) is the versioned artifact. A git tag matching
  `v*` drives [`.github/workflows/desktop.yml`](workflows/desktop.yml): each platform in the
  matrix (Linux, Windows, macOS) builds its installer and an updater manifest into a shared **draft**
  release, then the `publish` job flips that draft live once every platform's assets are in.
  A manual run is the **dry-run** — same matrix, nothing published — and it keeps each platform's
  installers for 7 days as an artifact named `mew-<version>-<os>-<arch>`, so a release candidate
  can be installed before any tag: `gh workflow run desktop.yml --ref <rc branch>`, then
  `gh run download <run id> --name mew-<version>-windows-x64` (or `-linux-x64`, `-macos-arm64`).
  On Windows the file to download and to name in release notes is the one-click setup,
  `MEW_<version>_x64-setup.exe`: no pages, no admin prompt, installed for the signed-in user, and
  MEW opens when it is done. The `.msi` beside it is for IT: per-machine (Program Files, admin),
  with Windows Installer's own wizard. See *Install proof* below.
  Installed, a build says its version on the last line of Settings (`MEW <version>`, as the shell
  itself reports it): read it there before ticking a candidate or a release as the one under test.
- **Web** (`app/dist`) ships from the same tree, dockerized and deployed separately — the
  multi-stage image runs tests and typecheck inside the build, then serves the static bundle on
  unprivileged nginx with a strict CSP. See the `Makefile` (`make image` / `make up` /
  `make refresh`) and `docker-compose.yml`. The web build names the version `tauri.conf.json`
  held when it was built, on the same last line of Settings. The image builds from `app/`, and
  `docker-compose.yml` hands it that file as a named build context (Compose 2.17 or later); a
  plain `docker build app/` needs `--build-arg MEW_VERSION=<version>`, and a build with no
  version stops rather than ship Settings without the line. It rides the same
  [`CHANGELOG.md`](../CHANGELOG.md) story as the matching desktop tag.

Both surfaces share one source of release notes: the [`CHANGELOG.md`](../CHANGELOG.md) at the
repo root, in [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format.

## Launch smoke: the Linux build has to open

A build is not a run. Every other desktop gate stops at compile and bundle, and the shoot proofs
stub the shell. So a dry-run's Linux leg also installs the `.deb` it just built into a clean Ubuntu
container (only the package's declared dependencies, plus the test tools), launches it, and fails
unless MEW's window and webview come up showing the week:

- [`desktop/scripts/launch-smoke.mjs`](../desktop/scripts/launch-smoke.mjs) starts the binary under
  `WebKitWebDriver` with `TAURI_WEBVIEW_AUTOMATION=true`. That makes Tauri hand the app's own
  webview to WebDriver, in release builds too. On Linux that is all `tauri-driver` does, so going
  direct needs no cargo install. The script then reads the real page: the bundled origin
  (`tauri://localhost`), the Tauri bridge, the title, a non-empty `#root`, MEW's stylesheet applied
  (the app root resolves the `--bg` token and paints a background), no error fallback anywhere
  (any `.err-boundary`, a panel as much as the full page), the boot curtain lifted, and the week
  page's Focus / Week switch with its dial or grid. Last, it reads the display's pixels inside the
  window until they show more than one flat colour, so a window that never paints fails as blank.
  Every unmet check is printed by name, then the tail of the app's log. Exit 1 means MEW did not
  come up (or the `.deb` would not install); exit 3 means the harness could not test (apt, Docker,
  Xvfb or the driver failed), so re-run rather than blame the app.
- Some of the selectors it reads are shared with other gates (`[aria-label="MEW loading"]` with
  the e2e boot helper, `.nx-stage` with the shoot harness, `.seg2` with five e2e specs) and some
  are its own (`.err-boundary`, `.err-head`, the `--bg` token; `.nxs1` is shared with one proof
  only). A renamed fallback class would not fail the smoke; it would quietly stop being checked.
  So its cases read the app source and fail, naming the file, when any selector it relies on is
  gone. They run in `release-guard`, which fires on every PR that touches `CHANGELOG.md`.
- [`desktop/scripts/launch-smoke.sh`](../desktop/scripts/launch-smoke.sh) is the container half. It
  is the one command, locally (Docker required) and in CI:

  ```sh
  gh run download <dry-run id> --name mew-<version>-linux-x64 --dir /tmp/mew-deb
  desktop/scripts/launch-smoke.sh --docker /tmp/mew-deb/deb/MEW_<version>_amd64.deb
  ```

  The screenshot of what the webview painted (`launch-smoke.png`), the DOM it read
  (`launch-smoke.json`) and the app's own log (`launch-smoke.log`) land in `./launch-smoke`. CI
  keeps the same three as the artifact `mew-<version>-linux-x64-launch-smoke`. Pass `--image` to
  match the Ubuntu the `.deb` was built on; CI passes its runner's.

**What it does not prove.** It covers Linux and WebKitGTK only. It says nothing about Windows
(WebView2) or macOS (WKWebView). Those are different webviews with different ways to fail, so a
green smoke does not replace opening the Windows and macOS installers by hand. Nor does it test
anything that needs a desktop session: the container has no session bus, so the tray, native
notifications and the global shortcut are not exercised, and the `gbrain` sidecar's health is not
asserted. It runs on a dry-run only and does not gate the tag path; whether it should is the
owner's call.

## Install proof: the Windows setup is one click

The Windows setup skips every wizard page: `desktop/src-tauri/windows/hooks.nsh` (Tauri's
`bundle.windows.nsis.installerHooks`) turns a double-click into the NSIS template's own passive
run, opens MEW when it is done, and asks once, at the start, before closing a MEW that is open,
whether it runs from the per-user folder or from an MSI install that setup is about to remove
(`desktop/src-tauri/windows/English.nsh` holds the prompt's words, which the uninstaller shows too).
The install is per-user (`installMode: currentUser`): the program goes to `%LOCALAPPDATA%\MEW`, and
the data lives apart from it, where it always has: the week and settings in the webview profile under
`%LOCALAPPDATA%\com.derpimort.mew\EBWebView`, the shell's own files under
`%APPDATA%\com.derpimort.mew` and `%LOCALAPPDATA%\com.derpimort.mew`, and the backups in
`Documents\MEW`. The uninstaller leaves all of them unless its "Delete the application data" box is
ticked, and never touches `Documents\MEW`.

A dry-run's Windows leg proves it on its clean runner
(`desktop/scripts/windows-install-proof.ps1`): a double-click that finishes with no input and opens
MEW once, for this user, with no admin rights asked; the uninstaller as Windows Settings runs it
with MEW open (its page, its question in words that fit it, and Cancel leaving MEW open) and the
data a silent uninstall leaves; an upgrade over the newest published release's per-user install,
with that MEW open (setup asks in a box that stays above other windows, OK goes on; one copy, the
data folders untouched); the updater's own passive run (`/P /UPDATE /R`) starting MEW exactly once;
a double-click on the same version with MEW open, where Cancel ends setup with no window left and
MEW still open, and OK is the one click before MEW opens again once; a switch from the MSI, whose
own removal question is the one click; and the same switch with the MSI's MEW open, where setup
asks about it first and OK comes before msiexec's question. The screenshots, the log and a summary
table land in the artifact `mew-<version>-windows-x64-install-proof`, and the table in the job summary.
The script shoots the whole screen and installs, closes and removes MEW, so it refuses to start off
CI (exit 2, before it writes anything) unless `-CleanVm` says it is on a clean virtual machine made
for it; the step checks that refusal first.

**What OK costs.** Setup closes an open MEW the way a Windows shutdown does, as the earlier
installer did: the saved week and settings stay, but the backup that was waiting is not written,
and a change MEW had not yet saved can be lost. Quitting MEW from its tray icon before running
setup takes that backup first; the prompt says so.

**What it does not prove.** The runner is elevated with UAC off, so the admin prompt an MSI user
meets when the setup removes the MSI is not on screen. The setup is unsigned, so on a normal
machine SmartScreen can stop it first ("Windows protected your PC": More info, then Run anyway)
until the file has a reputation; signing it is the owner's decision. The data folders are checked
by a file the proof leaves in each, not by reading the week. Like the Linux smoke, it runs on a
dry-run only and does not gate the tag path.

## Link proof: a chat link opens in the default browser on Windows

Every check that clicked a link in chat ran against a stand-in shell, so none clicked one inside
the real app. A dry-run's Windows leg runs
[`desktop/scripts/windows-link-proof.mjs`](../desktop/scripts/windows-link-proof.mjs) against the
release exe it just built (the file both installers carry):

- It opens WebView2's DevTools port for that exe alone: the WebView2 loader appends the
  machine policy `HKLM\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments`
  (a value named after the exe, `--remote-debugging-port=…`) to the arguments the app passes.
  A GitHub runner is elevated, and WebView2 150 and later ignore
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` and the per-user policy in an elevated process, so the
  machine policy is the way in (the variable is the fallback when it cannot be set). The policy
  comes out again when the script ends. The app runs as shipped, and the script reaches its
  page over the Chrome DevTools Protocol (Node's own WebSocket, no dependencies).
- A stand-in Ollama on `localhost:11434` (the CSP allows it) answers a question from MEW's
  evidence table, so the reply names `Leroy, 2009` and MEW puts that paper under it as a
  source. The reply also carries a markdown link of its own.
- For this Windows user, the `http` and `https` handlers run a stand-in browser that writes
  down the address Windows started it with.
- Before each click the script waits for the chat to settle: no new row, the log at the same
  height and no scroll for 6 s. That is longer than the app's 5-second engine tick, whose rows
  (the learn offer) can land after the reply. Past 45 s without that quiet the run stops as
  "could not test" and names the chat's last changes. It finds what it clicks inside the
  reply's own row, scrolls it to the centre, waits until its box holds still and reads the box
  again right before the press.
- The script clicks the source, then the reply's link, with trusted input, and fails unless
  each click opened its address once: one `openUrl` call for it, resolved; one start of the
  stand-in with it; and one refused `shell.open`, the shell plugin's own ask, read from the
  page's exception reason.
- Per click it keeps a window-level trace (the click's path, and whether it was handled by
  the time it bubbled back to the window), each `openUrl` call and how it ended, the IPC the
  webview sent, console warnings, new processes, and shots of the webview and the screen.
  After the press on the sources chip it records the chip's `aria-expanded`, whether its list
  shows, what was under the pointer and a shot (`source-chip`), so a miss says "the click did
  not open the list" and what the press met.
  A direct `openUrl` call to a third address comes last, so a red tells "the click never
  reached the opener" from "the opener refused". The artifact is
  `mew-<version>-windows-x64-link-proof`.

It replaces the user's browser handlers and sets a machine policy, so off a GitHub runner it
refuses unless given `--clean-vm` (the step checks that first). When it ends it leaves the
runner as it found it, because another proof can run after it on the same runner (the install
proof's first case is a clean machine): the handlers go back (saved first when they were there,
deleted when the run made them), the policy comes out with any key made for it, and MEW's
folders the run made are removed (its app data, roaming and local, and `Documents\MEW`); a
folder that was there before is left alone. Exit 1 names each link that did not open and why;
exit 3 means it could not test (no webview, or no reply); exit 4 names what it could not put
back. Its pure parts and the app landmarks it relies on are checked in `release-guard`. Like the
launch smoke, it runs on a dry-run only.

## The updater's signing key (set from 2026.12.1)

An installed MEW accepts an update only when the update's signature verifies against the public
key it was built with (`plugins.updater.pubkey` in `desktop/src-tauri/tauri.conf.json`). The
updater cannot skip that check.

- **Where the key lives.** The public half is committed in `plugins.updater.pubkey` (minisign key
  id `B1600916CDAB4720`). The private half and its password are the repository secrets
  `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. The maintainer holds the
  private half and its password; no one else reads, asks for or handles them, and no log,
  artifact, pull request or note carries them.
- **What each build does with it.** With the secret set, `desktop.yml`'s build job:
  - signs the updater artifacts (Windows: the `.msi` and the NSIS `-setup.exe`; macOS: the
    `.app.tar.gz`; Linux: the `.deb`) and, on a tag, uploads `latest.json` with an entry for each;
  - then verifies every signature it just made against the committed public key, the way the
    updater does (`desktop/scripts/verify-updater-signatures.mjs`, step "Verify the updater
    signatures against the committed public key"). A pair that does not match fails that step by
    name, and on a tag `publish` never makes the release live.
  A Linux install updates from the new `.deb`.
- **What "restart now" does on each platform.**
  - Windows: MEW's exit routine runs (the backup that waits, then the brain and Claude Code
    stop), the installer takes over, and MEW exits. The installer starts the new version when
    it is done. Each install kind updates in its own way: see *An update on Windows* below.
  - macOS: the updater swaps the app bundle in place, asking for an administrator password when
    its folder is not writable. Then MEW shuts down the way a quit does and starts the new
    version. The system starts it without bringing it to the front (`open -n -g`).
  - Linux: the updater installs the new `.deb` with `dpkg -i`, asking for the system password
    through pkexec. If pkexec is missing or the password is declined there, a second password
    box follows where zenity or kdialog is installed (a separate program MEW opens), and that
    password goes to `sudo -S`: the owner may be asked twice. Then MEW shuts down the way a quit
    does and starts the new version.
  An install that fails keeps the old version running. MEW says why in chat ("The update is on
  hold: …") and offers the update again at its next start.
- **If that check goes red on a tag.** The build has already put the signed installers and
  `latest.json` into the tag's draft release when the check runs. The red fails the `release`
  job, so `publish` never makes that draft live and no install sees it. To recover:
  1. delete that draft release;
  2. fix the pair: set the secrets to the private half of the committed key, or, if the
     committed public key is the wrong half, merge the right one through a pull request;
  3. tag again. If the committed key changed, delete the tag (`git push origin
     :refs/tags/vYYYY.M.PATCH`, and `git tag -d` locally) and tag the fixed commit. If only the
     secrets changed, re-run **all** jobs of the tag's run: a re-run of the failed jobs alone
     would leave the Linux `.deb` out of the new draft.
- **The half-set-up state fails early.** A signing secret with the placeholder (or an empty)
  public key fails the promotion and tag guards (`check-release-version.mjs --promotion` and
  `--tag`, which see `HAS_SIGNING_KEY`).
- **Losing or rotating the key costs one manual reinstall on every install.** Each install trusts
  only the public key it shipped with. Lose the private key or its password, or replace the pair,
  and no later update verifies on an existing install: each one must install a build carrying the
  new public key by hand, once; updates flow again after that. The maintainer keeps a backup of
  both.
- **2026.12.0 and earlier shipped the placeholder.** Those installs can verify no update at all, so
  2026.12.1 must be installed by hand on them once. From 2026.12.1 on, MEW updates itself.

## Proving an update by hand (macOS and Linux)

No CI run installs an update. The dry-run proves that MEW builds, signs and bundles, and the Linux
launch smoke installs a fresh `.deb`, not an update. Only a real update on a real desktop shows:

- the install itself (pkexec needs a desktop session with a polkit agent; the macOS bundle swap);
- MEW starting again, as the new version;
- the one-MEW lock handed over to the new process (a session bus name on Linux, a socket on
  macOS);
- the new window showing the week.

Do this once per platform for a release that changes the updater or the way out. Use a throwaway
signing pair made for the test, never the release key.

1. From `desktop/`, make the throwaway pair in a folder outside the repository:
   `pnpm tauri signer generate -w <scratch>/test.key`.
2. Write `<scratch>/test-a.json`. It puts the test key and a local endpoint in place of the
   release's for these builds alone; nothing committed changes:
   ```json
   {
     "bundle": { "createUpdaterArtifacts": true },
     "plugins": {
       "updater": {
         "pubkey": "<the one line in test.key.pub>",
         "endpoints": ["http://127.0.0.1:8765/latest.json"],
         "dangerousInsecureTransportProtocol": true
       }
     }
   }
   ```
   Copy it to `<scratch>/test-b.json` and add `"version": "2026.12.99"` (any version above A's).
3. Build both with the test pair, after the sidecar (`node scripts/build-sidecar.mjs`). Set
   `TAURI_SIGNING_PRIVATE_KEY` to `<scratch>/test.key` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
   to its password in the shell. Then build A, the version under test, with
   `pnpm tauri build --config <scratch>/test-a.json`, and keep its installer. Build B the same
   way with `test-b.json`.
4. Put B's update and a `latest.json` in a folder, and serve it with
   `python3 -m http.server 8765`. The update is the `.deb` on Linux, or `MEW.app.tar.gz` on
   macOS, with its `.sig` beside it:
   ```json
   {
     "version": "2026.12.99",
     "platforms": {
       "linux-x86_64-deb": {
         "signature": "<the .deb.sig's text>",
         "url": "http://127.0.0.1:8765/<B's .deb>"
       },
       "darwin-aarch64": {
         "signature": "<MEW.app.tar.gz.sig's text>",
         "url": "http://127.0.0.1:8765/MEW.app.tar.gz"
       }
     }
   }
   ```
   On an Intel Mac, use `darwin-x86_64`.
5. Install A as the owner would:
   - on Linux, `sudo dpkg -i` A's `.deb`;
   - on macOS, move A's app into `/Applications` first. An app started from the disk image, or
     from Downloads without moving it, runs from a translocated path, and its update fails.
   Start MEW and make one edit. On Linux, start it from the app menu, not from the terminal
   that ran `sudo`: the updater's last try is a plain `sudo`, which would ask in that terminal,
   or go ahead without asking while that terminal's `sudo` is still fresh. Wait for the line
   "v2026.12.99 is downloaded and ready", then tap "restart now".
6. Check each point and record it in the release's notes:
   - the password prompt. On Linux, pkexec asks: give it the password. On macOS an admin
     account gets none (see below);
   - MEW closes and comes back by itself, as B. On macOS, About MEW shows 2026.12.99. On Linux,
     `dpkg -s <name>` shows B's version (`dpkg-deb -f <B's .deb> Package` gives the name), and
     the running MEW's `/proc/<pid>/exe` does not end in `(deleted)`;
   - the edit made before the tap is there;
   - one MEW runs: one MEW process and one tray icon. A second launch brings the same window
     forward;
   - no brain or Claude Code process is left from A: note their process ids before the tap;
     they are gone after it. B starts its own brain; Claude Code starts again with the first
     turn that uses it;
   - where the window comes up. On macOS the system starts MEW without bringing it to the
     front: note whether the window sits behind the app in front, and that a click on MEW's
     Dock icon raises it. On Linux, note whether the new window takes focus (the window
     manager decides);
   - on Linux, a quit from the tray before the install answers closes MEW, and it stays
     closed. That is the designed outcome, not a failure. A quit while pkexec's box is up
     (only where the tray stays reachable: GNOME's box holds the pointer and the keys), or
     while `dpkg` runs: pkexec and `dpkg` go on without MEW, and once they finish, the next
     start runs B. A quit while MEW's own box is up (decline pkexec to reach it): that box
     stays on screen after MEW closes. Cancel it: a password given there goes nowhere, nothing
     installs, and the next start offers the update again. A quit after the install answers is
     held and ends in the restart, but that window is one backup flush with nothing on screen,
     too short to reach by hand. The rows prove it
     (`an_update_installed_outside_windows_shuts_mew_down_then_restarts_it`).

   Then the refusal: reinstall A, start it the same way, wait for the line again, tap "restart
   now", and decline every password prompt. MEW keeps running A and says "The update is on
   hold: …". On Linux, pkexec asks, then MEW's own box where zenity or kdialog is installed. On
   macOS an admin account gets no prompt: the bundle's folder is writable, so the update
   installs. To reach a prompt there, run this pass from a standard account, or with the app's
   folder not writable. That also takes the updater's admin path, which the plain swap never
   reaches.

   Last, on Linux where zenity or kdialog is installed, MEW's own box: reinstall A, start it
   the same way, tap "restart now", decline pkexec, and give the password to MEW's own box. MEW
   comes back as B.

## An update on Windows: each install kind, and proving it by hand

A Windows install updates with the kind of installer it came from, and stays where it is. What
follows is read from the sources this repository pins, at these versions: `tauri-plugin-updater`
2.11.0 and `tauri` 2.13.1 (`desktop/src-tauri/Cargo.lock`); the WiX and NSIS templates of
`tauri-bundler` 2.11.1 under `src/bundle/windows/`, which `@tauri-apps/cli` 2.13.1 pins
(`desktop/pnpm-lock.yaml`); `tauri-plugin-single-instance` 2.5.5; and `tauri-apps/tauri-action@v1`,
at commit `2bdb9344` when this was written (the tag moves). Line numbers are those versions'. What
no source settles is marked **unverified**.

**Which file it takes.** The bundler writes the installer's kind into MEW's program file
(`mew-desktop.exe`), once per package: the copy inside the `.msi` says `msi`, the copy inside the
setup `.exe` says `nsis` (tauri-bundler `src/bundle.rs:60-64`, `:93-97`, `:157-160`). A failed
write is only a warning there, so the release log is the proof: 2026.12.1's Windows build, in the
tag's desktop run, logged both ("Patching …\mew-desktop.exe with bundle type information: msi",
then the same with `nsis`). The updater looks in `latest.json` for `windows-x86_64-<kind>` first,
then `windows-x86_64` (updater `src/updater.rs:581`, `:618-626`; tauri-utils 2.11.1
`src/platform.rs:407-419`). tauri-action writes `windows-x86_64` and `windows-x86_64-msi` as the
`.msi`, and `windows-x86_64-nsis` as the setup `.exe`, since `desktop.yml` leaves
`updaterJsonPreferNsis` unset (`src/upload-version-json.ts:230-236`, `:312`, `:336-338`);
2026.12.1's `latest.json` has exactly those three. An update is taken only when its version is
higher (`updater.rs:578`) and its signature verifies (`updater.rs:740`). MEW sets no
`plugins.updater.windows`, so the install runs passive and the restart is on (updater
`src/config.rs:21-22`, `:91`; `updater.rs:197`).

**"restart now", both kinds.** MEW checks once, at its start, downloads in the background, and
then says, for example, "v2027.1.0 is downloaded and ready", with "restart now" (the check in
`setup`, `desktop/src-tauri/src/lib.rs`; the words in `app/src/state/store.ts`). MEW does not
check again while it runs: a MEW left open sees a new release at its next start. The tap runs the
updater's install, which:

- saves the file in a temporary folder (`updater.rs:956-964`, `:1000-1020`);
- runs MEW's exit routine, through the `on_before_exit` hook MEW sets in `setup`: the backup that
  waits, for up to 3 seconds (`FLUSH_WAIT`), then the brain, Claude Code and the MCP server stop,
  then Tauri's cleanup, which lets go of the single-instance lock (tauri `src/app.rs:1239-1245`;
  single-instance `src/platform_impl/windows.rs:48-55`);
- starts the installer and ends MEW at once (`updater.rs:835-876`).

The brain and Claude Code also sit in MEW's job, which ends them with MEW's process
(`ProcessJob` in `lib.rs`, `KillOnClose` in `crates/mew-agent/src/shutdown.rs`), so none is left
holding a file in the install folder. An installer that cannot be started starts MEW again, and
its launch check offers the update again (`install_in_order`, `shutdown.rs`).

**Installed from the `.msi` (per machine, in Program Files).**

- It takes `windows-x86_64-msi`, the `.msi`, and runs
  `msiexec /i <file> /passive /promptrestart AUTOLAUNCHAPP=True LAUNCHAPPARGS="…"`
  (`updater.rs:848-852`, `:910-937`; `config.rs:27-38`).
- The package is per machine (`msi/main.wxs:28`), so Windows asks for administrator approval
  before anything changes. No installer is signed (no `signCommand` or `certificateThumbprint` in
  `tauri.conf.json`), so the prompt names no verified publisher. The prompt itself is Windows'
  and **unverified** on CI, whose runner has UAC off.
- The upgrade code comes from the product name (`msi/mod.rs:620-629`) and the MSI version grows
  (`bundle.windows.wix.version`, 26.12.1 then 27.1.0), so it is a major upgrade
  (`main.wxs:40-44`): the old version goes, and the new one goes into the same folder, found from
  the old install's registry entry (`main.wxs:78-90`). One MEW, still per machine; no per-user
  copy is made.
- The Start-menu entry is made again. The desktop shortcut is made again only if it is still
  there (`main.wxs:94-98`, `:135`). Both point at the same `mew-desktop.exe` as before, so a
  taskbar pin keeps working.
- On screen: Windows Installer's small progress window (`/passive`), with no question. Then the
  package starts MEW once, from Program Files (`main.wxs:102`, `:397`: after the install, when
  `AUTOLAUNCHAPP` is set).
- If the administrator prompt is declined, or the install fails, nothing starts MEW: it ended
  before msiexec asked. Start it from the Start menu. It is still the old version, and it offers
  the update again. That a declined or failed install leaves the old version as it was is
  Windows Installer's rollback: **unverified** here.
- `/promptrestart` asks for a reboot only when a file was in use. None is expected after MEW's
  exit; **unverified**.

**Installed from the setup `.exe` (per user, in `%LOCALAPPDATA%\MEW`).**

- It takes `windows-x86_64-nsis`, the setup `.exe`, and runs it with `/P /UPDATE /R /ARGS …`
  (`updater.rs:884-909`; `config.rs:41-58`). The setup asks for no elevation
  (`nsis/installer.nsi:163-165`, with `installMode: currentUser`), so nothing is asked.
- `/UPDATE` skips the uninstall step (`nsis/includes/pages/reinstall.nsh:208-211`) and leaves the
  shortcuts as they are (`nsis/includes/shortcuts.nsh:40-47`, `:69-76`). The files are replaced
  in the same folder (`installer.nsi:354-358`). MEW's hooks leave an update to the template: no
  question, and no start of their own (`desktop/src-tauri/windows/hooks.nsh`, `MewOneClick` and
  `NSIS_HOOK_POSTINSTALL`).
- On screen: the setup's progress window, which closes itself. Then the template starts MEW once,
  as the signed-in user (`installer.nsi:515-527`). The install proof runs this command line on CI
  and sees MEW start exactly once.
- One MEW, per user. A computer that also has the MSI's copy loses that copy here: the setup
  removes a WiX install it finds, even in an update (`reinstall.nsh:69-94`, `:155-156`,
  `:200-206`), with msiexec's question and the administrator prompt.

**After the restart, both kinds.**

- The single-instance lock is a named mutex, `com.derpimort.mew-sim`: the identifier and nothing
  else, no folder and no version, since MEW does not turn on the plugin's `semver` feature
  (single-instance `src/platform_impl/windows.rs:81-95`). The new MEW takes it, and a second start
  hands over to its window.
- The data stays where it was, because its folders come from the identifier, not from the
  install folder: `%APPDATA%\com.derpimort.mew` and `%LOCALAPPDATA%\com.derpimort.mew` (tauri
  `src/path/desktop.rs:251-270`), the webview profile under the latter
  (`src/manager/webview.rs:580-585`), and the backups in `Documents\MEW`.

**Unverified: whether the MEW the MSI starts runs elevated.** The package starts it with
`Impersonate="yes"` (`main.wxs:102`), from an install that had administrator approval. Whether
Windows gives that process the user's plain rights or raised ones is Windows Installer's
behaviour, and no source here says. It matters for the lock: the plugin counts a MEW as running
only when Windows answers "already exists" (`windows.rs:95`). A start from the Start menu, with
plain rights, may get "access denied" from a raised MEW's lock instead, and open a second MEW
(Windows' behaviour: **unverified**). The data is the same either way, since it is the same
user. The proof below checks it. If `mew-desktop.exe` shows as elevated, quit MEW from its tray
icon and start it again from the Start menu. It then runs with plain rights. Say so in the
release's notes.

**Proving it by hand.** Before a tag, on a clean Windows virtual machine with UAC on, never on
someone's own computer:

1. Install the last published release's `.msi`. Start MEW from the Start menu, read the version
   on Settings' last line, make one edit, and quit MEW from its tray icon.
2. From a Command Prompt that is not elevated, run what the updater runs, with the candidate's
   `.msi` from a dry-run (artifact `mew-<version>-windows-x64`):
   `msiexec /i <candidate .msi> /passive /promptrestart AUTOLAUNCHAPP=True LAUNCHAPPARGS=""`.
3. Check each point, and record it in the release's notes:
   - one administrator prompt, then the progress window, and no other question;
   - MEW opens by itself, once, and Settings' last line shows the new version;
   - Settings > Apps > Installed apps lists one MEW, at the new version. `Program Files\MEW`
     holds it, and there is no `%LOCALAPPDATA%\MEW`;
   - the edit is there;
   - Task Manager > Details, with the "Elevated" column added (right-click a column header,
     "Select columns"): `mew-desktop.exe` shows "No". If it shows "Yes", quit MEW from the tray,
     start it from the Start menu, look again, and record both answers;
   - a second start from the Start menu brings the same window forward, with one
     `mew-desktop.exe` in Details and one tray icon.
4. The same for a setup `.exe` install: install the last release's setup `.exe`, make one edit,
   quit MEW, and run `<candidate setup .exe> /P /UPDATE /R`. Check the same points: no prompt at
   all, MEW in `%LOCALAPPDATA%\MEW`, and no `Program Files\MEW`.

After the tag, the first real update on an MSI install is checked against the same list. It is the
only run that also proves the download, the signature check and the choice of file.

**What no automated run proves.** No CI run updates a Windows install. The install proof runs the
setup `.exe` with the updater's flags (`/P /UPDATE /R /ARGS`) over the per-user install it has
just made, started by the proof, not by the updater. Nothing runs `msiexec /i` over an older
`.msi`. Nothing
shows the administrator prompt, the updater's download and signature check on Windows, its choice
of file, whether the MEW the MSI starts is elevated, or the lock passing from the old MEW to the
new.

**For the release notes.** A "How to update" line the promotion can lift, with the version filled
in:

> **How to update:** at its next start MEW downloads YYYY.M.PATCH and says "vYYYY.M.PATCH is
> downloaded and ready". Choose "restart now", and MEW opens again as YYYY.M.PATCH, with your
> week as it was. On Windows, an install from the `.msi` (in Program Files) first asks for
> administrator approval, and one from the setup `.exe` asks nothing; on Linux, the system asks
> for your password. If you decline, start MEW again: it offers the update once more.

## Versioning: CalVer (since 2026.9.0)

MEW's desktop version is the **calendar**: `YYYY.M.PATCH`. It is still a valid semver, so the
updater keeps ordering releases correctly (`2026.9.0` > `0.7.0`).

| Piece | Shape | Example: first release of September 2026 |
|---|---|---|
| RC branch | `vYYYY.MM-rcN` — month zero-padded; `N` counts the month's release cycles (the second September release is `v2026.09-rc2`) | `v2026.09-rc1` |
| `version` in `desktop/src-tauri/tauri.conf.json` on the RC | `YYYY.M.PATCH-rc.N` — `N` counts the candidate builds within that cycle (a re-spun candidate is `-rc.2`; the branch stays) | `2026.9.0-rc.1` |
| `version` after the promotion PR (on `main`) | `YYYY.M.PATCH` | `2026.9.0` |
| Release tag | `vYYYY.M.PATCH`, must equal the config | `v2026.9.0` |
| `bundle.windows.wix.version` (the MSI's version) | `(YYYY-2000).M.PATCH`, prerelease dropped | `26.9.0` |
| `version` in `desktop/package.json` | mirrors the config, same string | `2026.9.0-rc.1` → `2026.9.0` |

- **No leading zero in the version's month** (`2026.9.0`, never `2026.09.0`): semver forbids
  leading zeros in numeric identifiers and Tauri parses the field as semver. The RC *branch* keeps
  the zero-padded month because it is a label, not a version.
- **`PATCH` counts the releases within the month.** The second September release: RC branch
  `v2026.09-rc2`, config `2026.9.1-rc.1` → promotion `2026.9.1`, tag `v2026.9.1`, MSI `26.9.1`.
  The first October release resets to `2026.10.0` (branch `v2026.10-rc1`, MSI `26.10.0`).
- **The MSI needs its own version.** WiX's ProductVersion caps the major and minor at 255, so a
  bare `2026` fails the Windows build. `bundle.windows.wix.version` overrides it with
  `(YYYY-2000).M.PATCH`. NSIS, deb and dmg take the full CalVer version.
- **When an RC is cut** — a new month's `-rc1` or a same-month PATCH like `v2026.09-rc2` — set
  `version` = `YYYY.M.PATCH-rc.1` **and** `bundle.windows.wix.version` = `(YYYY-2000).M.PATCH`
  together (the guard fails on a mismatch); a PATCH moves the MSI version too (`26.9.1`).
  Both stay through the RC; the promotion PR only strips `-rc.N` from `version` — the MSI
  version already has no prerelease, so it does not move at promotion.

`desktop/scripts/check-release-version.mjs` enforces all of it, and every mode first checks the
CalVer shape + the MSI mapping: `--shape` runs in the `release-guard` workflow
(`.github/workflows/release-guard.yml`, its own so a desktop-only change skips the app's gates) on every PR that
touches `tauri.conf.json`, `desktop/package.json` or the guard (together with the guard's own
cases), and before every desktop build (tag or dry-run); `--promotion` on the `v*-rc*` → `main` PR
(also rejects a prerelease); `--tag vYYYY.M.PATCH` on the tag push (also requires a well-formed tag
equal to the config, and on a mismatch names both fixes: re-tag from the config, or bump the
config to the tag). Its cases live in `desktop/scripts/__tests__/check-release-version.test.mjs`
(`pnpm --dir desktop test`).

`desktop/scripts/check-changelog.mjs` guards the release notes in the same workflow. It runs on every
PR that touches `CHANGELOG.md`, and it checks two families:

- **No repeats inside `[Unreleased]`** — never the same section heading or bullet twice. Every PR adds
  its own line and squash merges make the others re-sync with a keep-both, which once re-introduced
  seven whole sections; that body becomes the release body at promotion, so a duplicate is a release
  defect rather than a nit.
- **The link-reference block stays in step with the headings** (#186) — every `## [X.Y.Z]` has a
  matching `[X.Y.Z]:` line, every version reference has a heading above it, `[Unreleased]:` compares
  `v<newest released version>...HEAD`, and no version label is defined twice. This is step 1's third
  part, the one that used to be guarded by nothing: skip it and the new version renders as plain text
  where every other version is a link while every gate passes. Only each version link's *existence* is
  checked, not its range — the ranges are history and do not all read `v<prev>...v<this>` (`[0.3.0]`
  ends at a bare sha), so a stricter rule would fail on the committed file.

Both families read the file with **fenced code blocks removed**, the way a renderer does: a link block
inside a fence must not satisfy the existence check, and an example `## [X.Y.Z]` shown in a fence — as
this document does — must not be counted as a release. Its cases live beside the version guard's
(`pnpm --dir desktop test`).

That file is **hand-edited, never formatted.** `pnpm format:check` is `prettier . --check` run from
`app/`, so the root `CHANGELOG.md` sits outside the format gate on purpose. Running prettier over it
rewrites the whole file — a blank line after every heading, `*emphasis*` into `_emphasis_`, re-wrapped
continuation lines — which collides with every other open PR's bullet and, worse, edits the sections
of releases that already shipped. Their text is what every audit of these notes rests on, so it stays
byte-identical once a version is cut. Match the surrounding style by hand (a `###` heading followed
straight by its bullets) and check the edit with `node desktop/scripts/check-changelog.mjs CHANGELOG.md`.

The shell's lockfile, `desktop/src-tauri/Cargo.lock`, is checked in the same workflow, as its last
step, on every PR that touches it or one of the shell's `Cargo.toml` files. `cargo metadata --locked`
resolves the whole workspace against the lock, for every platform, without compiling. It fails when
a requirement in any of those `Cargo.toml` files is not met by the lock (cargo would have to rewrite
it), and when a checksum in the lock is not the one crates.io records for that version. Two gates
already hold the lock that way, with a compile: `mew-bridge.yml`'s `cargo test --locked` on PRs that
touch `desktop/src-tauri/**`, and `desktop.yml`'s `cargo check --locked` on PRs into `main`. This
step gives the same answer in seconds, as a named step of the check PRs into the RC read. It does
not say the lock is the newest it could be, nor that every version in it is still published: a
locked version that was since yanked still resolves. The release job's own `tauri build` still runs
without `--locked`.

Releases before 2026.9.0 (`v0.1.1` … `v0.7.0`) were SemVer; their tags and changelog sections stand.

## Closing keywords: put them where the COMMIT can see them

`Closes #N` in a pull request body does nothing on a PR **into the RC**, and is the whole mechanism
on the **promotion** PR. The difference is the base branch, and conflating the two is what made this
section wrong until #192:

| PR base | does the description link issues? |
|---|---|
| `v*-rc*` — every feature PR | **No.** GitHub links closing keywords only for the default branch, so the body is inert and the keyword has to reach the commit. Everything below applies. |
| `main` — the promotion | **Yes, and it is the mechanism.** GitHub links them when the body is *saved*, before any merge and with nothing to remember at the click. |

Measured on the v2026.9.0 promotion (#185): twenty-five issues were listed to close, the squash box
was **not** cleared — its body is 3,915 lines of un-replaced commit messages carrying exactly four
closing keywords — and all twenty-five closed anyway, **twenty-one of them on the description
alone**. So on the promotion the description is the mechanism and the squash box is the redundancy,
not the other way round.

It only works **un-fenced**. GitHub does not read closing keywords inside a code fence: `totalCount`
was 0 while the block was fenced and 25 after un-fencing, with promotion #32 (one bare `Closes`, one
linked issue) as the control. A fenced block and an un-fenced one are byte-identical to every other
gate we run, which is why `desktop/scripts/check-promotion-closes.mjs` exists (#192).

For a PR into the RC, the rest of this section stands. `gh pr merge --squash` builds the squash
message from GitHub's default — the PR title plus a bullet per commit carrying that commit's **whole
message, body and all** — or from exactly the text you pass with `--body`. The PR body never reaches
it. Three merges on the 2026.9.0 RC proved it the hard way: one kept its keyword only because the
merger happened to retype it into `--body`, and two lost theirs, so shipped fixes were left looking
unfinished.

**A keyword aimed at a PULL REQUEST closes nothing.** GitHub links closing keywords to
**issues only**, so `Closes #172` — where 172 is a PR — is inert. It is the same class as a
keyword in an RC body: it reads as working and does nothing. This RC carries one, in
`9bdaafd`'s message; the effect is nil because that PR was already closed, but a number in
the promotion block that turns out to be a PR leaves the issue you meant still open.

Check a number you are unsure of before the click:

```sh
gh api repos/Derpimort/mew/issues/<n> --jq 'if .pull_request then "PR" else "issue" end'
```

Two places this bites, and they differ:

- **in the promotion description** — `check-promotion-closes.mjs --linked` catches it, because
  GitHub will not link it and the guard fails on the difference. Its message now names this as
  a cause; before, it offered "re-save the body and re-read", which for a PR number can never
  work. **Without `--linked` the body-only check passes it**, since the body is well-formed.
- **in a commit message on the RC** — nothing checks it at all. The set you extract with the
  `git log … | grep -oiE` recipe below is the set of keywords *written*, not the set that will
  *close*; resolve each number to an issue before trusting the list.

**And it fires in the other direction too.** GitHub reads no context, so a keyword anywhere in a
commit message closes that issue — including inside ordinary prose. This RC closes one issue purely
by accident, from the sentence *"the comment says whoever **fixes #161** deletes the skip"* buried in
a commit body. On a crew that writes thorough commit messages that is a live foot-gun both ways: we
nearly lost a close we wanted and got one we never asked for. Write `issue #161` or `for #161` when
you mean to reference rather than close.

So, per merge:

```sh
gh pr merge <n> --squash --body "… Closes #N."
git show -s --format=%B <merge-sha> | grep -c Closes     # verify in the COMMIT, not the PR
```

And note **when** the keyword fires: GitHub auto-closes only from the **default branch**, so a
keyword merged into a `v*-rc*` branch does nothing until that commit reaches `main` at promotion.
That is the behaviour you want — the issue closes when the fix actually ships — but it means a
missing keyword is invisible for the whole RC and only bites at promotion.

**Recovering a keyword you already lost:** do not force-push an amended commit onto a shared RC to
fix bookkeeping — that trades a wrong list for a rewritten history everyone has already pulled. Put
the missing `Closes #N` lines in the **promotion PR's** own squash body instead; they fire from
`main` exactly the same way.

## Cutting a release (maintainer)

0. **Put every closing keyword in the promotion PR's DESCRIPTION, un-fenced.** A plain list, not a
   code fence — that is what actually closes the issues, and it needs nothing of you at the click.
   Pasting the same block into the squash body as well is *also fine and not required*: it buys a
   readable commit message on `main`, not the closes. List **every** issue the RC fixes, not only
   the ones missing a keyword today: the keywords an RC already has live inside individual commit messages, and a
   **squashed** promotion carries none of those messages to `main` (78 of them on 2026.9.0), so they
   evaporate. The whole list is the only form that is correct under a squash *and* a merge commit,
   and a redundant `Closes` is a no-op.

   **The list itself lives on an issue, not in this file.** For 2026.9.0 that is
   [#168](https://github.com/Derpimort/mew/issues/168), kept current by whoever holds the RC; a new
   cycle opens its own checklist issue and this step points at that one. The reason is not filing
   preference: the list **moved twice in two ticks** while this paragraph was being written (sixteen
   → seventeen when an audit found a missed fix, and an open audit could have moved it again). A
   moving list inside a durable doc is wrong between edits, and two copies means nobody can say which
   is canonical. So this file carries the **rule and the check**, which do not move; the issue carries
   the **list**, which does — and the owner meets the issue at promotion anyway, where it survives
   scrolling.

   **The block has two kinds of line, and the issue labels them.** Most are **fixes that shipped in
   this RC** — their issues close because the work is done. One is a **working artefact consumed by
   the promotion itself**, the checklist issue the owner is pasting from, which finishes at the moment
   the promotion lands and nowhere else:

   ```
   Closes #168   (the promotion checklist itself — consumed by this promotion, not a fix)
   ```

   Same mechanism, different claim. The trailing comment is inert to GitHub — the keyword matches
   wherever it sits in the line — and it keeps *"how many fixes did this RC close"* answerable from
   the block. That line is also the one kind the method below **cannot** produce, so it is added by
   hand: no commit mentions the checklist issue, because the promotion is what finishes it.

   **Build the list by subtraction, not from memory.** The first pass at this block was assembled
   by reading the merge log and it missed `#149` — a fix that shipped in `75501a2`, mentioned in
   that commit's subject, and simply not noticed. Intersect instead:

   ```sh
   git log --format=%B origin/main..origin/<rc branch> | grep -oE '#[0-9]+' | tr -d '#' | sort -u > /tmp/ref
   gh issue list --state open --limit 200 --json number --jq '.[].number' | sort -u > /tmp/open
   comm -12 /tmp/ref /tmp/open      # every open issue this RC touched — the candidates
   ```

   (Both sides use plain `sort -u`: `comm` compares lexically, so a `sort -n` on one side makes it
   report the files as unsorted and silently drop rows.)

   Then justify each candidate OUT of the list, **in writing, on the issue**: an issue stays open on
   purpose when it is slice-style with slices still open, when the RC only referenced it, or when the
   owner is still deciding. That direction cannot lose a fix by inattention; reading the log for
   things to add can, and did. The written exclusions are the half that makes the list checkable —
   a number nobody can audit is just a claim, while a named exclusion can be disagreed with.

   **One `Closes` per line, and this is the one thing no check can do for you.** Laying the block
   out in columns to save space — `Closes #139, #161, #176, #182` — closes exactly **one** issue.
   GitHub links only the first number on such a line, and the guard below parses it the same way,
   so the tool and the platform agree with each other while four issues silently stay open. Both
   halves of the check say yes. No check can tell "meant one" from "meant four", which is why the
   rule lives here in prose rather than in the script: it is addressed to the human, and it is the
   only part of this step a green ✓ cannot cover for you.

   **Check it BEFORE the click — that is the advantage of this path.** The link set is readable on
   the still-open PR, so a fenced or short block is fixable while it costs nothing:

   ```sh
   gh api repos/Derpimort/mew/pulls/<n> --jq .body > /tmp/body.md
   gh api graphql -f query='query{repository(owner:"Derpimort",name:"mew"){
     pullRequest(number:<n>){closingIssuesReferences(first:100){nodes{number}}}}}' \
     --jq '[.data.repository.pullRequest.closingIssuesReferences.nodes[].number]|join(",")'
   node desktop/scripts/check-promotion-closes.mjs /tmp/body.md --linked <that list>
   ```

   It fails on the **difference**, not on zero: a keyword hidden in a fence or an HTML comment, an
   issue GitHub has not linked, and one linked that the body never claimed each name themselves. A
   promotion whose description closes **nothing** fails too, rather than passing on an empty set.
   Read the exit code from the command — through a pipe you get the pipe's.

   **Pass `--linked` even when the list comes back empty.** An empty result is not a missing
   argument, it is GitHub telling you it linked nothing — the exact state this step exists to catch
   — and the guard now treats it that way and fails. (It did not always: `--linked ""` used to read
   as "not supplied" and exit 0, so the recipe above handed the guard the one input that switched it
   off, precisely when it mattered.) With no `--linked` at all the guard checks only what is visible
   in the body and says `LIVE LINK SET NOT CHECKED` — a ✓ there is half an answer, not a clearance.

   **Do not count lines.** `grep -c "Closes #"` read 3 on the v2026.9.0 promotion commit, `grep -c
   "^Closes #"` read 2, and the truth was 4: keywords appear at line start, mid-prose (*"… Closes
   #139 — the second of …"*) and lowercase (*"fixes #161"*). Compare the **set** against the
   checklist issue's block, never a count:

   ```sh
   git log -1 --format=%B <the promotion commit on main> \
     | grep -oiE '\b(clos(e|es|ed)|fix(es|ed)?|resolve[sd]?) #[0-9]+' \
     | grep -oE '[0-9]+' | sort -un
   ```

   If something is short, nothing about the code is affected — the remaining issues just need
   closing by hand.
1. **Move `[Unreleased]` into a version.** In `CHANGELOG.md`, rename the `[Unreleased]` heading
   to the new version with today's date (`## [2026.9.0] — 2026-09-18`), then open a fresh empty
   `[Unreleased]` above it. Update the link-reference block at the bottom: add the new version's
   `compare` link and re-point `[Unreleased]` to `vYYYY.M.PATCH...HEAD`.
2. **Bump the shell version to the clean `YYYY.M.PATCH`** in the promotion PR, before any tag:
   `version` in `desktop/src-tauri/tauri.conf.json` and in `desktop/package.json` (strip the
   `-rc.N`). `bundle.windows.wix.version` was set at the RC cut and stays. Then
   `node desktop/scripts/check-release-version.mjs --promotion` must pass — the installers and
   the updater manifest are stamped from the config, not the tag.
3. **Tag and push** (the tag must equal the config; `--tag` re-checks it before building):
   ```sh
   git tag v2026.9.0
   git push origin v2026.9.0
   ```
   The tag triggers the `release` matrix (installers + updater manifest into a draft) and the
   live model-contract `smoke` job.
   **Never tag `v2026.9.0`:** its build has a high Tauri advisory, so 2026.12.0 ships in its place.
4. **Set the GitHub Release description.** CI names the release `MEW vYYYY.M.PATCH`. Paste that
   version's `CHANGELOG.md` section as the release body so users see the same story everywhere:
   ```sh
   # after `publish` flips the draft live (or against the draft, before)
   awk '/^## \[2026.9.0\]/{f=1;next} /^## \[/{f=0} f' CHANGELOG.md \
     | gh release edit v2026.9.0 --repo Derpimort/mew --notes-file -
   ```
   The `awk` slices out just that version's block (everything between its `## [version]` heading
   and the next `## [`), which is exactly the GitHub Release body.

   **2026.12.0 carries 2026.9.0 as well.** 2026.9.0 reached `main` on 2026-09-18 (`36f1736`) and
   was never tagged or published, so its notes have never been a release body. The `v2026.12.0`
   body is the `[2026.12.0]` section followed by the whole `[2026.9.0]` section, its heading
   included. The two sit next to each other in the file, so one slice from the `[2026.12.0]`
   heading down to `[0.7.0]` takes both. Run it only **after the `publish` job has finished**:
   that job sets the notes from the `[2026.12.0]` section alone (`desktop.yml`, *Set release
   notes from CHANGELOG.md*) and would overwrite an earlier edit, so the "against the draft,
   before" option above does not apply to this release:
   ```sh
   # only once `publish` has finished: never against the draft
   awk '/^## \[2026.12.0\]/{f=1;next} /^## \[0.7.0\]/{f=0} f' CHANGELOG.md \
     | gh release edit v2026.12.0 --repo Derpimort/mew --notes-file -
   ```
   Releases after 2026.12.0 go back to their own section alone.

## Automation hook (future)

The manual paste above is the contract; the natural next step is to do it in CI. After the
`publish` job in `desktop.yml`, a small step can read the just-tagged version's section out of
`CHANGELOG.md` (the same `awk` slice) and `gh release edit "$TAG" --notes-file -`, so the
release body is filled from the changelog with no hand edits. This is intentionally deferred to
keep release cuts auditable by hand first; when added, it does not change the maintainer's job —
the source of truth stays the `CHANGELOG.md` entry. [Conventional Commits](https://www.conventionalcommits.org/)
would let the `[Unreleased]` section itself be drafted from history.
