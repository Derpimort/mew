#!/usr/bin/env node
// Linux launch smoke: start the BUILT desktop app and fail unless its window and its webview
// come up showing MEW. Every other desktop gate stops at compile and bundle, and the shoot
// proofs stub the shell, so until this a release could ship a .deb that opens a blank window.
//
// HOW IT SEES INSIDE THE APP. Tauri's WebKitGTK runtime turns on WebKit's automation for the
// app's first webview when TAURI_WEBVIEW_AUTOMATION=true (read at runtime in release builds
// too: tauri-runtime-wry 2.11.4 and 2.14.0, i.e. Tauri 2.11 and 2.13, carry the same line).
// WebKitWebDriver (Ubuntu package webkitgtk-webdriver; webkit2gtk-driver before 26.04) then
// launches the binary and attaches to THAT webview — wry hands over the app's own webview, it
// never makes a new one.
// That is all tauri-driver does on Linux (set that variable, start WebKitWebDriver, rename
// one capability), so this script talks W3C WebDriver to WebKitWebDriver directly and needs
// no cargo install. Nothing here is tied to a Tauri version: the check is a running binary
// plus a DOM, and the session reports the binary's own wry version.
//
// WHAT HAS TO BE TRUE, in the order they are reported (judgeDom, judgePaint):
//   - a WebDriver session: the app started and gave the driver its webview;
//   - the webview is on the bundled app (tauri://localhost), inside the shell
//     (window.__TAURI_INTERNALS__), titled MEW;
//   - #root is not empty (the app's script mounted — a missing entry chunk fails here);
//     MEW's stylesheet applied (the app root resolves the --bg design token and paints a
//     background — an unstyled MEW still has every landmark, and black-on-white text clears
//     the paint floor, so only the page can tell); no error fallback (.err-boundary) is
//     showing anywhere, panel or full page; the boot curtain has lifted; and the week page is
//     up: its Focus / Week switch and either the Focus dial or the Week grid;
//   - WHERE THOSE SELECTORS ARE SHARED, AND WHERE THEY ARE NOT. [aria-label="MEW loading"] is
//     what app/e2e/helpers.ts waits on; .nx-stage is what app/scripts/lib/harness.mjs and most
//     shoot proofs wait on; .seg2 buttons are clicked by five e2e specs and five proofs. So a
//     rename of those breaks an earlier gate too. .nxs1 is used by one proof (shoot-allday),
//     and .err-boundary / .err-head / --bg by this check alone — and a renamed fallback class
//     would not fail here, it would quietly stop being checked. The test file therefore reads
//     the app source and fails when any selector this probe relies on is gone from where it
//     lives (LANDMARKS below); release-guard runs it on every PR that touches CHANGELOG.md;
//   - the window is on the X display and painted: within the timeout, the screen pixels
//     inside the window's rect stop being one flat colour. That reads the display server, not
//     the DOM, so a window whose page exists but never paints fails too.
//
// WHAT IT CANNOT TELL YOU: anything about Windows (WebView2) or macOS (WKWebView). Those are
// different webviews with different failure modes; this runs WebKitGTK on Linux only. Nor, on
// Linux, anything that needs a desktop session: the container has no session bus, so the tray,
// native notifications and the global shortcut are not exercised, and the gbrain sidecar's
// health is not asserted. What it proves is the window, the webview and the week page.
//
// Usage (the wrapper launch-smoke.sh installs the .deb and the tools in a clean container):
//   node desktop/scripts/launch-smoke.mjs --app <binary> [--out <dir>] [--timeout <seconds>]
// Needs on PATH: WebKitWebDriver, Xvfb, xwd. Node 18+ (no dependencies).
// Writes to --out (default ./launch-smoke): launch-smoke.png (what the webview painted),
// launch-smoke.json (the last DOM snapshot, window rect and paint stats),
// launch-smoke.log (WebKitWebDriver's and the app's own stderr) and launch-smoke.xvfb.log.
// Exit 0 = MEW came up, 1 = it did not (each unmet check named), 2 = bad usage or a missing tool,
// 3 = could not test: the harness itself failed (Xvfb, WebKitWebDriver, xwd), so nothing was
// proven either way about the app. A gate can tell "the app is broken" from "re-run".

import { spawn, spawnSync } from 'node:child_process'
import { accessSync, constants, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { delimiter, join, resolve } from 'node:path'

/** The bundled app's origin: tauri://localhost on Linux and macOS, http(s)://tauri.localhost on
    Windows. Only the first can occur here; the second is accepted so the rule reads the same. */
const BUNDLED_ORIGIN = /^(tauri:\/\/localhost|https?:\/\/tauri\.localhost)(\/|$)/

/** Runs INSIDE the webview (serialized and sent as a WebDriver script), so it must stay
    self-contained: no closures, nothing from this module. It only reads the page. */
export function probe() {
  const root = document.getElementById('root')
  const app = root ? root.firstElementChild : null
  const css = app ? getComputedStyle(app) : null
  return {
    href: location.href,
    title: document.title,
    shell: '__TAURI_INTERNALS__' in window,
    root: root ? root.childElementCount : null,
    // what MEW's stylesheet gives the element it mounts: the design token and a painted background
    token: css ? css.getPropertyValue('--bg').trim() : null,
    background: css ? css.backgroundColor : null,
    sheets: Array.from(document.styleSheets).filter((sh) => {
      try {
        return sh.cssRules.length > 0
      } catch {
        return false
      }
    }).length,
    fallbacks: Array.from(document.querySelectorAll('.err-boundary')).map((e) => {
      const head = e.querySelector('.err-head')
      const text = (head ? head.textContent : e.textContent).replace(/\s+/g, ' ').trim().slice(0, 120)
      return e.classList.contains('err-full') ? `${text} (full page)` : text
    }),
    booting: !!document.querySelector('[aria-label="MEW loading"]'),
    switcher: Array.from(document.querySelectorAll('.seg2 button')).map((b) => b.textContent.trim()),
    stage: document.querySelector('.nx-stage') ? 'focus' : document.querySelector('.nxs1') ? 'week' : null,
  }
}

/** Every selector or token probe() relies on, and the app source it must still be found in.
    The cases read these files: a rename there fails release-guard instead of silently turning
    a check here into one that can never fire. Paths are relative to the repo root. */
export const LANDMARKS = [
  { needle: 'id="root"', file: 'app/index.html', why: '#root, where MEW mounts' },
  { needle: 'MEW — My Entire Week', file: 'app/index.html', why: 'the title the probe expects to start with MEW' },
  { needle: '--bg:', file: 'app/src/ui/tokens.css', why: 'the design token that proves the stylesheet applied' },
  { needle: "'err-boundary'", file: 'app/src/ui/components/ErrorBoundary.tsx', why: 'every error fallback' },
  { needle: '"err-head"', file: 'app/src/ui/components/ErrorBoundary.tsx', why: 'the fallback\'s heading, quoted in the failure' },
  { needle: "' err-full'", file: 'app/src/ui/components/ErrorBoundary.tsx', why: 'the full-page fallback, named as such' },
  { needle: 'ariaLabel="MEW loading"', file: 'app/src/App.tsx', why: 'the boot curtain' },
  { needle: "'seg2'", file: 'app/src/ui/primitives/index.tsx', why: 'the Focus / Week switch: the Segc primitive in its top-bar look' },
  { needle: 'look="nav"', file: 'app/src/ui/pages/MainPage.tsx', why: 'the week page renders the Focus / Week switch in that look' },
  { needle: '"nx-stage"', file: 'app/src/ui/components/FocusOrbit.tsx', why: 'the Focus dial' },
  { needle: '"nxs1"', file: 'app/src/ui/components/WeekColumns.tsx', why: 'the Week grid' },
]

/** Pure: every way this DOM snapshot falls short of "MEW is showing", most fundamental first.
    An empty list means the webview is showing the app's week page. */
export function judgeDom(s) {
  if (!s || typeof s !== 'object') return ['the webview returned no page snapshot at all']
  const out = []
  if (!BUNDLED_ORIGIN.test(String(s.href))) {
    out.push(`the webview is not on the bundled app (tauri://localhost): it is on "${s.href}"`)
  }
  if (!s.shell) {
    out.push('window.__TAURI_INTERNALS__ is missing: the page is not running inside the Tauri shell')
  }
  if (!/^MEW\b/.test(String(s.title))) {
    out.push(`the page title is "${s.title}", not MEW's ("MEW — My Entire Week")`)
  }
  if (s.root === null || s.root === undefined) {
    out.push('there is no #root element: this is not MEW\'s index.html')
  } else if (s.root === 0) {
    out.push('#root is empty: the app\'s script never mounted, so the webview is blank')
  }
  if (s.root > 0 && (!s.token || /^(transparent|rgba\(0, 0, 0, 0\))$/.test(String(s.background)))) {
    out.push(
      `MEW's stylesheet did not apply: the app root has ${s.token ? `--bg ${s.token}` : 'no --bg design token'} ` +
        `and a ${s.background || 'missing'} background (${s.sheets ?? 0} stylesheet(s) loaded), so the page is unstyled`
    )
  }
  const fb = Array.isArray(s.fallbacks) ? s.fallbacks : []
  if (fb.length) {
    out.push(`an error fallback (.err-boundary) is showing in place of part of MEW: ${fb.map((f) => `"${f}"`).join(', ')}`)
  }
  if (s.booting) {
    out.push('the boot curtain ([aria-label="MEW loading"]) never lifted: the week did not finish loading')
  }
  const sw = Array.isArray(s.switcher) ? s.switcher : []
  if (!sw.includes('Focus') || !sw.includes('Week')) {
    out.push('the week page\'s Focus / Week switch (.seg2) is not there')
  }
  if (!s.stage) out.push('neither the Focus dial (.nx-stage) nor the Week grid (.nxs1) rendered')
  return out
}

/** Pure: decode an XWD screen dump (what `xwd -root` writes). The header is 25 big-endian
    CARD32s (X11/XWDFile.h) followed by the window name, then `ncolors` 12-byte colormap
    entries, then `height` rows of `bytes_per_line` bytes. Only ZPixmap TrueColor at 24 or 32
    bits per pixel is accepted — what Xvfb serves at depth 24. The row stride comes from the
    header, never from width × bytes: Xvfb at depth 24 packs 3-byte pixels into 4-byte-wide rows. */
export function parseXwd(buf) {
  if (!buf || buf.length < 100) throw new Error('not an XWD dump: shorter than its own header')
  const f = (i) => buf.readUInt32BE(i * 4)
  const headerSize = f(0)
  const version = f(1)
  const format = f(2)
  const width = f(4)
  const height = f(5)
  const byteOrder = f(7)
  const bitsPerPixel = f(11)
  const bytesPerLine = f(12)
  const masks = { r: f(14), g: f(15), b: f(16) }
  const ncolors = f(19)
  if (version !== 7) throw new Error(`not an XWD v7 dump (file_version ${version})`)
  if (format !== 2) throw new Error(`XWD pixmap_format ${format} is not ZPixmap (2)`)
  if (bitsPerPixel !== 24 && bitsPerPixel !== 32) {
    throw new Error(`XWD bits_per_pixel ${bitsPerPixel} is not supported (24 or 32 only)`)
  }
  const bpp = bitsPerPixel / 8
  if (bytesPerLine < width * bpp) {
    throw new Error(`XWD bytes_per_line ${bytesPerLine} is narrower than ${width} pixels`)
  }
  const offset = headerSize + ncolors * 12
  if (buf.length < offset + height * bytesPerLine) {
    throw new Error(`XWD dump is truncated: ${buf.length} bytes, its header promises ${offset + height * bytesPerLine}`)
  }
  const shift = (m) => (m ? 31 - Math.clz32(m & -m) : 0)
  const sh = { r: shift(masks.r), g: shift(masks.g), b: shift(masks.b) }
  /** 0xRRGGBB at (x, y), whatever the dump's byte order and channel masks */
  function rgb(x, y) {
    const at = offset + y * bytesPerLine + x * bpp
    let v = 0
    if (byteOrder === 0) for (let i = bpp - 1; i >= 0; i--) v = v * 256 + buf[at + i]
    else for (let i = 0; i < bpp; i++) v = v * 256 + buf[at + i]
    const r = (v & masks.r) >>> sh.r
    const g = (v & masks.g) >>> sh.g
    const b = (v & masks.b) >>> sh.b
    return ((r & 255) << 16) | ((g & 255) << 8) | (b & 255)
  }
  return { width, height, rgb }
}

/** Pure: colour statistics of the screen inside `rect` (clipped to the screen). */
export function paintStats(img, rect) {
  const x0 = Math.max(0, Math.floor(rect.x))
  const y0 = Math.max(0, Math.floor(rect.y))
  const x1 = Math.min(img.width, Math.floor(rect.x + rect.width))
  const y1 = Math.min(img.height, Math.floor(rect.y + rect.height))
  const counts = new Map()
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const c = img.rgb(x, y)
      counts.set(c, (counts.get(c) ?? 0) + 1)
    }
  }
  const pixels = Math.max(0, x1 - x0) * Math.max(0, y1 - y0)
  let dominant = 0
  let dominantCount = 0
  for (const [c, n] of counts) {
    if (n > dominantCount) {
      dominant = c
      dominantCount = n
    }
  }
  return {
    pixels,
    colours: counts.size,
    dominant: '#' + dominant.toString(16).padStart(6, '0'),
    dominantShare: pixels ? dominantCount / pixels : 1,
  }
}

/** Measured on a release .deb under Xvfb: the painted 1440x900 window held 12,810 colours,
    the most common (#030304, the backdrop) on 29.6% of its pixels; the bare display beside it
    is 1 colour on 100%. These floors sit far from both ends, so neither a theme change nor a
    calmer first screen trips them, while a blank or unpainted window — one flat colour plus at
    most a little antialiasing — cannot pass. */
export const PAINT_FLOOR = { colours: 64, maxDominantShare: 0.9 }

/** Pure: why the window, as seen on the display, does not count as painted. */
export function judgePaint(stats, rect, floor = PAINT_FLOOR) {
  const where = `${rect.width}x${rect.height}+${rect.x}+${rect.y}`
  if (!stats.pixels) return [`the window (${where}) is not on the display at all`]
  if (stats.colours < floor.colours || stats.dominantShare > floor.maxDominantShare) {
    const pct = (stats.dominantShare * 100).toFixed(1)
    return [
      `the window (${where}) is on the display but blank: ${pct}% of its pixels are ${stats.dominant}, ` +
        `${stats.colours} colour(s) in all (a painted MEW needs ≥ ${floor.colours} and ≤ ${floor.maxDominantShare * 100}% in one)`,
    ]
  }
  return []
}

/** The harness failed, not (provably) the app: exit 3 instead of 1. */
class Untestable extends Error {}

// ── the run ────────────────────────────────────────────────────────────────────────────────

function args(argv) {
  const o = { app: null, out: 'launch-smoke', timeout: 60 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--app') o.app = argv[++i]
    else if (a === '--out') o.out = argv[++i]
    else if (a === '--timeout') o.timeout = Number(argv[++i])
    else if (a === '-h' || a === '--help') o.help = true
    else throw new Error(`unknown argument: ${a}`)
  }
  return o
}

function onPath(bin) {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    try {
      accessSync(join(dir, bin), constants.X_OK)
      return true
    } catch {
      /* next */
    }
  }
  return false
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function freePort() {
  return new Promise((res, rej) => {
    const s = createServer()
    s.once('error', rej)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => res(port))
    })
  })
}

/** Start Xvfb on a display number it picks itself (-displayfd), so nothing already on :99 matters. */
function startXvfb(logFd) {
  return new Promise((res, rej) => {
    const x = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1920x1080x24', '-nolisten', 'tcp'], {
      stdio: ['ignore', logFd, logFd, 'pipe'],
    })
    let got = ''
    const t = setTimeout(() => rej(new Error('Xvfb did not report a display within 10s')), 10_000)
    x.once('error', (e) => {
      clearTimeout(t)
      rej(e)
    })
    x.once('exit', (code) => {
      clearTimeout(t)
      rej(new Error(`Xvfb exited (${code}) before reporting a display`))
    })
    x.stdio[3].on('data', (d) => {
      got += d
      if (got.includes('\n')) {
        clearTimeout(t)
        x.removeAllListeners('exit')
        res({ proc: x, display: `:${got.trim()}` })
      }
    })
  })
}

async function wd(base, method, path, body, timeoutMs = 30_000) {
  const r = await fetch(base + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || (j.value && j.value.error)) {
    const v = j.value ?? {}
    throw new Error(`${method} ${path}: ${v.error ?? r.status}${v.message ? ` — ${v.message}` : ''}`)
  }
  return j.value
}

function tail(file, n = 25) {
  try {
    return readFileSync(file, 'utf8').trimEnd().split('\n').slice(-n).join('\n')
  } catch {
    return '(no log)'
  }
}

async function main() {
  let o
  try {
    o = args(process.argv.slice(2))
  } catch (e) {
    console.error(`launch smoke: ${e.message}`)
    process.exit(2)
  }
  if (o.help || !o.app) {
    console.error('usage: node desktop/scripts/launch-smoke.mjs --app <binary> [--out <dir>] [--timeout <seconds>]')
    process.exit(o.help ? 0 : 2)
  }
  if (!Number.isFinite(o.timeout) || o.timeout <= 0) {
    console.error(`launch smoke: --timeout must be a positive number of seconds, got ${o.timeout}`)
    process.exit(2)
  }
  const app = resolve(o.app)
  try {
    accessSync(app, constants.X_OK)
  } catch {
    console.error(`launch smoke: ${app} is not an executable file`)
    process.exit(2)
  }
  const missing = ['WebKitWebDriver', 'Xvfb', 'xwd'].filter((b) => !onPath(b))
  if (missing.length) {
    console.error(`launch smoke: not on PATH: ${missing.join(', ')} (packages webkitgtk-webdriver or webkit2gtk-driver, xvfb, x11-apps)`)
    process.exit(2)
  }

  const out = resolve(o.out)
  mkdirSync(out, { recursive: true })
  const logFile = join(out, 'launch-smoke.log')
  const logFd = openSync(logFile, 'w')
  const xvfbLogFd = openSync(join(out, 'launch-smoke.xvfb.log'), 'w')
  const report = { app, startedAt: new Date().toISOString() }
  const failures = []
  const untestable = []
  const kids = []
  let base = null
  let session = null
  const t0 = Date.now()
  const secs = () => ((Date.now() - t0) / 1000).toFixed(1)

  const cleanup = async () => {
    if (session && base) await wd(base, 'DELETE', `/session/${session}`, null, 10_000).catch(() => {})
    session = null
    for (const k of kids.reverse()) {
      // the driver runs in its own process group: -pid takes the app and its sidecar with it
      try {
        process.kill(k.group ? -k.proc.pid : k.proc.pid, 'SIGTERM')
      } catch {
        /* already gone */
      }
    }
  }
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.once(sig, () => cleanup().finally(() => process.exit(1)))
  }

  console.log(`launch smoke: ${app}`)
  try {
    const x = await startXvfb(xvfbLogFd).catch((e) => {
      throw new Untestable(`could not test: no X display (${e.message})`)
    })
    kids.push({ proc: x.proc })
    const port = await freePort().catch((e) => {
      throw new Untestable(`could not test: no free port for WebKitWebDriver (${e.message})`)
    })
    const driver = spawn('WebKitWebDriver', [`--port=${port}`], {
      stdio: ['ignore', logFd, logFd],
      detached: true,
      env: { ...process.env, DISPLAY: x.display, TAURI_WEBVIEW_AUTOMATION: 'true' },
    })
    kids.push({ proc: driver, group: true })
    base = `http://127.0.0.1:${port}`
    for (let i = 0; ; i++) {
      const up = await wd(base, 'GET', '/status', null, 2_000).catch(() => null)
      if (up && up.ready !== false) break
      if (i > 50) throw new Untestable('could not test: WebKitWebDriver never answered /status')
      await sleep(200)
    }

    // 1. the window: the app starts and hands the driver its webview
    let caps
    try {
      const s = await wd(
        base,
        'POST',
        '/session',
        { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: app, args: [] } } } },
        o.timeout * 1000
      )
      session = s.sessionId
      caps = s.capabilities ?? {}
    } catch (e) {
      const why = e.name === 'TimeoutError' ? `no webview after ${o.timeout}s` : e.message
      throw new Error(`window: the app never handed WebKitWebDriver a webview — it did not start, or died first (${why})`)
    }
    report.webview = `${caps.browserName} ${caps.browserVersion}`
    console.log(`✓ window: the app started and gave WebKitWebDriver its webview (${report.webview}) at ${secs()}s`)

    // 2. the webview: poll the DOM until it shows MEW's week page, or time runs out
    const script = { script: `return (${probe.toString()})()`, args: [] }
    const deadline = Date.now() + o.timeout * 1000
    let snap = null
    let dom = ['the page was never read']
    for (;;) {
      snap = await wd(base, 'POST', `/session/${session}/execute/sync`, script, 10_000).catch((e) => ({ error: e.message }))
      dom = snap && snap.error ? [`the page could not be read: ${snap.error}`] : judgeDom(snap)
      if (dom.length === 0 || Date.now() > deadline) break
      await sleep(500)
    }
    report.dom = snap
    if (dom.length) {
      failures.push(...dom)
      console.log(`✗ webview: ${o.timeout}s after launch MEW is not showing —`)
      for (const d of dom) console.log(`    - ${d}`)
    } else {
      console.log(
        `✓ webview: MEW is showing at ${secs()}s — ${snap.href}, "${snap.title}", ` +
          `the week page with its Focus / Week switch and the ${snap.stage === 'focus' ? 'Focus dial' : 'Week grid'}`
      )
    }

    // 3. on screen: the X display really has the window painted where GTK says it is. Read on a
    //    failure too, where it is the second, independent witness to the same blank window.
    //    Polled, not read once: the display trails the DOM. WebKit composites in software under
    //    Xvfb, and on a busy machine the screen still showed the boot curtain's flat #060708 a
    //    full second after the DOM said the week was up (2 of 5 local runs, with the
    //    screenshot taken moments later fully painted). A window that is really blank stays
    //    blank for the whole budget, so polling costs the negative case time, never its verdict.
    const rect = await wd(base, 'GET', `/session/${session}/window/rect`).catch((e) => {
      throw new Untestable(`could not test: the window rect could not be read (${e.message})`)
    })
    report.rect = rect
    const paintDeadline = Date.now() + (dom.length ? 0 : o.timeout * 1000)
    let stats
    let paint
    let reads = 0
    for (;;) {
      const dump = spawnSync('xwd', ['-root', '-silent', '-display', x.display], {
        maxBuffer: 64 * 1024 * 1024,
      })
      if (dump.status !== 0) throw new Untestable(`could not test: xwd failed: ${String(dump.stderr).trim()}`)
      reads++
      let img
      try {
        img = parseXwd(dump.stdout)
      } catch (e) {
        throw new Untestable(`could not test: the screen dump could not be read (${e.message})`)
      }
      stats = paintStats(img, rect)
      paint = judgePaint(stats, rect)
      if (paint.length === 0 || Date.now() >= paintDeadline) break
      await sleep(500)
    }
    report.paint = { ...stats, reads }
    if (paint.length) {
      failures.push(...paint)
      const over = dom.length ? 'read once, after the DOM check timed out' : `read ${reads}x over ${o.timeout}s`
      for (const p of paint) console.log(`✗ on screen: ${p} (${over})`)
    } else {
      console.log(
        `✓ on screen: the ${rect.width}x${rect.height} window at +${rect.x}+${rect.y} is painted at ${secs()}s ` +
          `(screen read ${reads}x) — ${stats.colours} colours, the most common (${stats.dominant}) covers ` +
          `${(stats.dominantShare * 100).toFixed(0)}%`
      )
    }
  } catch (e) {
    if (e instanceof Untestable) untestable.push(e.message)
    else failures.push(e.message)
    console.log(`✗ ${e.message}`)
  }

  // the screenshot is kept either way: on a failure it is the picture of what came up instead
  if (session) {
    const png = await wd(base, 'GET', `/session/${session}/screenshot`, null, 15_000).catch(() => null)
    if (png) {
      writeFileSync(join(out, 'launch-smoke.png'), Buffer.from(png, 'base64'))
      console.log('  screenshot kept as launch-smoke.png')
    }
  }
  await cleanup()
  report.failures = failures
  report.untestable = untestable
  writeFileSync(join(out, 'launch-smoke.json'), JSON.stringify(report, null, 2) + '\n')

  if (failures.length) {
    console.log(`\nFAIL — MEW did not come up (${failures.length} unmet). The last of launch-smoke.log (driver + app stderr):`)
    console.log(tail(logFile).replace(/^/gm, '  | '))
    process.exit(1)
  }
  if (untestable.length) {
    console.log(`\nCOULD NOT TEST — the harness failed before it could judge MEW (exit 3; re-run). The last of launch-smoke.log:`)
    console.log(tail(logFile).replace(/^/gm, '  | '))
    process.exit(3)
  }
  console.log(`PASS — MEW launched and showed its week in ${secs()}s (Linux / WebKitGTK only).`)
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) await main()
