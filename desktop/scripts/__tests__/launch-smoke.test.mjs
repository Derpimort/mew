// Cases for the Linux launch smoke's pure half: the DOM verdict, the XWD screen-dump reader
// and the paint verdict, plus the CLI's usage errors. The launch itself needs a display, a
// WebDriver and a built .deb, so it runs in desktop.yml's dry-run (and locally through
// launch-smoke.sh --docker), not here. Run: `pnpm --dir desktop test`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { judgeDom, judgePaint, LANDMARKS, paintStats, parseXwd, probe, PAINT_FLOOR } from '../launch-smoke.mjs'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'launch-smoke.mjs')
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

/** what probe() returned from a release .deb (Tauri 2.13.1) once MEW was up (first run, so the tour is open) */
const SHOWING = {
  href: 'tauri://localhost',
  title: 'MEW — My Entire Week',
  shell: true,
  root: 1,
  token: '#060708',
  background: 'rgb(6, 7, 8)',
  sheets: 1,
  fallbacks: [],
  booting: false,
  switcher: ['Focus', 'Week'],
  stage: 'focus',
}

/** the same app with its entry script gone: index.html loads, its CSS too, nothing mounts */
const BLANK = { ...SHOWING, root: 0, token: null, background: null, switcher: [], stage: null }

/** the same app with its stylesheet gone: every landmark renders, as plain black-on-white HTML */
const UNSTYLED = { ...SHOWING, token: '', background: 'rgba(0, 0, 0, 0)', sheets: 0 }

test('judgeDom: the week page inside the shell is MEW showing', () => {
  assert.deepEqual(judgeDom(SHOWING), [])
  assert.deepEqual(judgeDom({ ...SHOWING, stage: 'week' }), [], 'the Week grid counts as the stage too')
})

test('judgeDom: a blank webview fails, and says #root is empty before anything downstream', () => {
  const v = judgeDom(BLANK)
  assert.match(v[0], /#root is empty: the app's script never mounted, so the webview is blank/)
  assert.ok(v.some((m) => /Focus \/ Week switch \(\.seg2\)/.test(m)))
  assert.ok(v.some((m) => /\.nx-stage.*\.nxs1/.test(m)))
  assert.ok(!v.some((m) => /stylesheet/.test(m)), 'an empty #root says nothing about the CSS')
})

test('judgeDom: MEW without its stylesheet fails, though every landmark is there', () => {
  const v = judgeDom(UNSTYLED)
  assert.equal(v.length, 1)
  assert.match(v[0], /MEW's stylesheet did not apply: the app root has no --bg design token and a rgba\(0, 0, 0, 0\) background \(0 stylesheet\(s\) loaded\), so the page is unstyled/)
  // a token that resolves on an element painting nothing is still not MEW's stylesheet at work
  assert.match(judgeDom({ ...SHOWING, background: 'transparent' })[0], /--bg #060708 and a transparent background/)
  assert.match(judgeDom({ ...SHOWING, token: '' })[0], /no --bg design token/)
  // the light theme is styled too
  assert.deepEqual(judgeDom({ ...SHOWING, token: '#fdfbf6', background: 'rgb(253, 251, 246)' }), [])
})

test('judgeDom: still behind the boot curtain is not showing', () => {
  const v = judgeDom({ ...SHOWING, booting: true, switcher: [], stage: null })
  assert.match(v[0], /boot curtain \(\[aria-label="MEW loading"\]\) never lifted/)
})

test('judgeDom: any error fallback fails, a panel as much as the full page, each named', () => {
  // the week up, the switch and the dial there, and one panel in its fallback: not MEW showing
  const panel = judgeDom({ ...SHOWING, fallbacks: ['the tour hit a snag'] })
  assert.deepEqual(panel, ['an error fallback (.err-boundary) is showing in place of part of MEW: "the tour hit a snag"'])
  const full = judgeDom({ ...SHOWING, fallbacks: ['mew hit a snag (full page)'], switcher: [], stage: null })
  assert.match(full[0], /"mew hit a snag \(full page\)"/)
  assert.match(judgeDom({ ...SHOWING, fallbacks: ['the stage hit a snag', 'the session hit a snag'] })[0], /"the stage hit a snag", "the session hit a snag"/)
})

test('judgeDom: a page that is not the bundled app, or not in the shell, or not MEW', () => {
  assert.match(judgeDom({ ...SHOWING, href: 'about:blank' })[0], /not on the bundled app.*"about:blank"/)
  assert.match(judgeDom({ ...SHOWING, href: 'tauri://localhostile/' })[0], /not on the bundled app/)
  assert.deepEqual(judgeDom({ ...SHOWING, href: 'http://tauri.localhost/' }), [], 'the Windows origin reads the same')
  assert.match(judgeDom({ ...SHOWING, shell: false })[0], /__TAURI_INTERNALS__ is missing/)
  assert.match(judgeDom({ ...SHOWING, title: '' })[0], /page title is "", not MEW's/)
  assert.match(judgeDom({ ...SHOWING, title: 'MEWS' })[0], /page title is "MEWS"/)
  assert.match(judgeDom({ ...SHOWING, root: null })[0], /no #root element/)
})

test('judgeDom: half a switch is no switch, and no snapshot is a failure, not a pass', () => {
  assert.match(judgeDom({ ...SHOWING, switcher: ['Focus'] })[0], /Focus \/ Week switch/)
  assert.match(judgeDom(null)[0], /no page snapshot/)
  assert.match(judgeDom('nope')[0], /no page snapshot/)
})

/** A minimal page for probe(), which reads only these globals. */
function withPage(page, fn) {
  const saved = {}
  for (const k of ['document', 'location', 'window', 'getComputedStyle']) {
    saved[k] = Object.getOwnPropertyDescriptor(globalThis, k)
  }
  const el = (text = '') => ({ textContent: text })
  const sel = new Map(Object.entries(page.selectors ?? {}))
  const app = page.root > 0 ? { style: page.style ?? { '--bg': ' #060708', backgroundColor: 'rgb(6, 7, 8)' } } : null
  const fallback = ({ head, full }) => ({
    textContent: `❯_ ${head} nothing was lost ↻ reload`,
    querySelector: (q) => (q === '.err-head' ? el(`  ${head} `) : null),
    classList: { contains: (c) => c === 'err-full' && !!full },
  })
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      title: page.title,
      styleSheets: page.sheets ?? [{ cssRules: [1, 2] }],
      getElementById: (id) =>
        id === 'root' && page.root !== null ? { childElementCount: page.root, firstElementChild: app } : null,
      querySelector: (q) => (sel.has(q) ? el(sel.get(q)) : null),
      querySelectorAll: (q) =>
        q === '.seg2 button'
          ? page.buttons.map((b) => el(` ${b} `))
          : q === '.err-boundary'
            ? (page.fallbacks ?? []).map(fallback)
            : [],
    },
  })
  Object.defineProperty(globalThis, 'getComputedStyle', {
    configurable: true,
    value: (e) => ({ getPropertyValue: (k) => e.style[k] ?? '', backgroundColor: e.style.backgroundColor }),
  })
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { href: page.href } })
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: page.shell ? { __TAURI_INTERNALS__: {} } : {},
  })
  try {
    return fn()
  } finally {
    for (const [k, d] of Object.entries(saved)) {
      if (d) Object.defineProperty(globalThis, k, d)
      else delete globalThis[k]
    }
  }
}

const PAGE = { href: 'tauri://localhost', title: 'MEW — My Entire Week', shell: true, root: 1 }

test('probe → judgeDom: what the probe reads is what the verdict checks', () => {
  const up = withPage({ ...PAGE, buttons: ['Focus', 'Week'], selectors: { '.nx-stage': '' } }, probe)
  assert.deepEqual(up, SHOWING)
  assert.deepEqual(judgeDom(up), [])

  const blank = withPage({ ...PAGE, root: 0, buttons: [] }, probe)
  assert.deepEqual(blank, BLANK)

  // a sheet whose rules cannot be read (cross-origin) counts as not loaded, never throws
  const unstyled = withPage(
    {
      ...PAGE,
      buttons: ['Focus', 'Week'],
      selectors: { '.nx-stage': '' },
      style: { backgroundColor: 'rgba(0, 0, 0, 0)' },
      sheets: [
        {
          get cssRules() {
            throw new Error('SecurityError')
          },
        },
      ],
    },
    probe
  )
  assert.deepEqual(unstyled, UNSTYLED)

  const panels = withPage(
    {
      ...PAGE,
      buttons: ['Focus', 'Week'],
      selectors: { '.nx-stage': '' },
      fallbacks: [{ head: 'the tour hit a snag' }, { head: 'mew hit a snag', full: true }],
    },
    probe
  )
  assert.deepEqual(panels.fallbacks, ['the tour hit a snag', 'mew hit a snag (full page)'])
})

test('every selector the probe relies on is still where the app renders it', () => {
  // a renamed fallback class would not fail the smoke, it would quietly stop being checked;
  // this is the tripwire, and it names the landmark and the file it went missing from
  assert.ok(LANDMARKS.length >= 10)
  for (const { needle, file, why } of LANDMARKS) {
    const text = readFileSync(join(REPO, file), 'utf8')
    assert.ok(text.includes(needle), `${file} no longer contains ${needle} (${why}): update probe() and LANDMARKS together`)
  }
  // and every selector probe() queries is one LANDMARKS guards
  const queried = [...probe.toString().matchAll(/'(\.[a-z0-9-]+)/g)]
  assert.ok(queried.length >= 5, `found only ${queried.length} class selectors in probe(): the scan itself is broken`)
  for (const q of queried) {
    const cls = q[1].slice(1)
    assert.ok(LANDMARKS.some((l) => l.needle.includes(cls)), `probe() queries .${cls}, which LANDMARKS does not guard`)
  }
})

/** Build an XWD v7 ZPixmap dump the way xwd lays one out (X11/XWDFile.h). */
function xwd({ width, height, bpp = 24, bytesPerLine, byteOrder = 0, ncolors = 2, pixel }) {
  const name = Buffer.from('xwdump\0')
  const header = Buffer.alloc(100)
  const fields = [
    100 + name.length, 7, 2, 24, width, height, 0, byteOrder, 32, byteOrder, 32, bpp,
    bytesPerLine ?? width * (bpp / 8), 4, 0xff0000, 0x00ff00, 0x0000ff, 8, 256, ncolors,
    width, height, 0, 0, 0,
  ]
  fields.forEach((v, i) => header.writeUInt32BE(v, i * 4))
  const stride = fields[12]
  const pixels = Buffer.alloc(height * stride, 0xee) // padding bytes are junk on purpose
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = pixel(x, y)
      const n = bpp / 8
      for (let i = 0; i < n; i++) {
        const byte = (v >>> (8 * i)) & 255 // least significant first
        pixels[y * stride + x * n + (byteOrder === 0 ? i : n - 1 - i)] = byte
      }
    }
  }
  return Buffer.concat([header, name, Buffer.alloc(ncolors * 12), pixels])
}

const gradient = (x, y) => ((x * 40) << 16) | ((y * 40) << 8) | 0x07

test('parseXwd: 24-bit pixels in padded rows — the stride is the header\'s, not width × 3', () => {
  // Xvfb at depth 24 writes 3-byte pixels into rows padded to 4 bytes per pixel
  const img = parseXwd(xwd({ width: 5, height: 3, bpp: 24, bytesPerLine: 5 * 4, pixel: gradient }))
  assert.equal(img.width, 5)
  assert.equal(img.height, 3)
  for (let y = 0; y < 3; y++) for (let x = 0; x < 5; x++) assert.equal(img.rgb(x, y), gradient(x, y))
})

test('parseXwd: 32-bit pixels, either byte order', () => {
  for (const byteOrder of [0, 1]) {
    const img = parseXwd(xwd({ width: 4, height: 2, bpp: 32, byteOrder, pixel: gradient }))
    assert.equal(img.rgb(3, 1), gradient(3, 1), `byte_order ${byteOrder}`)
    assert.equal(img.rgb(0, 0), gradient(0, 0), `byte_order ${byteOrder}`)
  }
})

test('parseXwd: refuses what it cannot read, by name', () => {
  const ok = xwd({ width: 2, height: 2, pixel: gradient })
  const edit = (i, v) => {
    const b = Buffer.from(ok)
    b.writeUInt32BE(v, i * 4)
    return b
  }
  assert.throws(() => parseXwd(Buffer.alloc(10)), /shorter than its own header/)
  assert.throws(() => parseXwd(edit(1, 6)), /not an XWD v7 dump/)
  assert.throws(() => parseXwd(edit(2, 1)), /not ZPixmap/)
  assert.throws(() => parseXwd(edit(11, 16)), /bits_per_pixel 16 is not supported/)
  assert.throws(() => parseXwd(edit(12, 5)), /narrower than 2 pixels/)
  assert.throws(() => parseXwd(ok.subarray(0, ok.length - 1)), /truncated/)
})

test('paintStats: counts inside the rect only, clipped to the screen', () => {
  // a 10x10 screen, black, with a 4x4 window at +2+3 holding 16 distinct colours
  const img = parseXwd(
    xwd({
      width: 10,
      height: 10,
      bpp: 32,
      pixel: (x, y) => (x >= 2 && x < 6 && y >= 3 && y < 7 ? 0x101010 + (y - 3) * 4 + (x - 2) : 0),
    })
  )
  const s = paintStats(img, { x: 2, y: 3, width: 4, height: 4 })
  assert.equal(s.pixels, 16)
  assert.equal(s.colours, 16)
  assert.equal(s.dominantShare, 1 / 16)
  const whole = paintStats(img, { x: 0, y: 0, width: 10, height: 10 })
  assert.equal(whole.dominant, '#000000')
  assert.equal(whole.dominantShare, 84 / 100)
  assert.equal(paintStats(img, { x: 8, y: 8, width: 5, height: 5 }).pixels, 4, 'clipped at the edge')
  assert.equal(paintStats(img, { x: 20, y: 0, width: 5, height: 5 }).pixels, 0, 'wholly off-screen')
})

test('judgePaint: one flat colour is blank, MEW-like variety is painted, off-screen is named', () => {
  const rect = { x: 80, y: 50, width: 1440, height: 900 }
  const flat = { pixels: 1296000, colours: 1, dominant: '#060708', dominantShare: 1 }
  const [m] = judgePaint(flat, rect)
  assert.match(m, /window \(1440x900\+80\+50\) is on the display but blank: 100\.0% of its pixels are #060708, 1 colour/)
  // a real painted MEW window, as measured
  assert.deepEqual(judgePaint({ pixels: 1296000, colours: 12810, dominant: '#030304', dominantShare: 0.296 }, rect), [])
  // a flat page with antialiased edges is still blank
  assert.equal(judgePaint({ pixels: 1296000, colours: 40, dominant: '#ffffff', dominantShare: 0.97 }, rect).length, 1)
  // lots of colours but one dominates (a single small widget on an empty page)
  assert.equal(judgePaint({ pixels: 1296000, colours: 900, dominant: '#ffffff', dominantShare: 0.95 }, rect).length, 1)
  assert.match(judgePaint({ pixels: 0, colours: 0, dominant: '#000000', dominantShare: 1 }, rect)[0], /not on the display at all/)
  assert.ok(PAINT_FLOOR.colours > 1 && PAINT_FLOOR.maxDominantShare < 1)
})

test('CLI: usage errors exit 2 before anything is launched', () => {
  const run = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { encoding: 'utf8' })
  const none = run()
  assert.equal(none.status, 2)
  assert.match(none.stderr, /usage: node desktop\/scripts\/launch-smoke\.mjs --app <binary>/)
  assert.equal(run('--help').status, 0)
  const bogus = run('--app', join(dirname(SCRIPT), 'no-such-binary'))
  assert.equal(bogus.status, 2)
  assert.match(bogus.stderr, /no-such-binary is not an executable file/)
  assert.match(run('--frobnicate').stderr, /unknown argument: --frobnicate/)
  assert.match(run('--app', process.execPath, '--timeout', '0').stderr, /--timeout must be a positive number/)
})
