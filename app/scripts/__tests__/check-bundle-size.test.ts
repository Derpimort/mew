import { describe, expect, it } from 'vitest'
import {
  BUDGETS,
  ENTRY_PRELOADS_MAX,
  categorize,
  checkPreloads,
  entryPreloads,
  evaluate,
  eagerFiles,
  formatReport,
} from '../check-bundle-size.mjs'

const KB = 1024

// A chunk set that mirrors a healthy build, each comfortably under budget.
function healthyChunks() {
  return [
    { file: 'assets/index-x.js', name: 'index', isEntry: true, bytes: 300 * KB },
    { file: 'assets/vendor-x.js', name: 'vendor', isEntry: false, bytes: 280 * KB },
    { file: 'assets/three-x.js', name: 'three', isEntry: false, bytes: 850 * KB },
    { file: 'assets/ai-x.js', name: 'ai', isEntry: false, bytes: 470 * KB },
    { file: 'assets/aiAdapter-x.js', name: 'aiAdapter', isEntry: false, bytes: 13 * KB },
  ]
}

describe('bundle-size budget policy', () => {
  it('sorts chunks into categories by manifest role + name', () => {
    expect(categorize({ isEntry: true, name: 'index' })).toBe('main')
    expect(categorize({ isEntry: false, name: 'vendor' })).toBe('vendor')
    expect(categorize({ isEntry: false, name: 'three' })).toBe('three')
    expect(categorize({ isEntry: false, name: 'ai' })).toBe('ai')
    expect(categorize({ isEntry: false, name: 'aiAdapter' })).toBe('lazy')
  })

  it('passes a healthy build (every chunk + total within budget)', () => {
    const result = evaluate(healthyChunks())
    expect(result.ok).toBe(true)
    expect(result.failures).toEqual([])
    expect(result.totalOver).toBe(false)
  })

  it('fails when the main chunk regresses by 50KB past its budget (acceptance: a +50KB main regression fails)', () => {
    // main budget is 520KB; sit at 480KB so a +50KB regression lands at 530KB.
    const chunks = healthyChunks()
    chunks[0].bytes = 480 * KB
    expect(evaluate(chunks).ok).toBe(true) // baseline within budget

    chunks[0].bytes += 50 * KB // the regression
    const regressed = evaluate(chunks)
    expect(regressed.ok).toBe(false)
    expect(
      regressed.failures.some((f) => f.includes('assets/index-x.js') && f.includes('main'))
    ).toBe(true)
  })

  it('flags an oversized lazy chunk against the strict 300KB default', () => {
    const chunks = healthyChunks()
    chunks.push({ file: 'assets/huge-lazy.js', name: 'huge-lazy', isEntry: false, bytes: 320 * KB })
    const result = evaluate(chunks)
    expect(result.ok).toBe(false)
    expect(result.failures.some((f) => f.includes('huge-lazy') && f.includes('lazy'))).toBe(true)
  })

  it('fails when the total exceeds the total budget even if every chunk is individually fine', () => {
    // Many medium lazy chunks, each under 300KB, summing past the 2300KB total.
    const chunks = Array.from({ length: 10 }, (_, i) => ({
      file: `assets/part-${i}.js`,
      name: `part-${i}`,
      isEntry: i === 0,
      bytes: 250 * KB,
    }))
    const result = evaluate(chunks)
    expect(result.chunks.every((c) => !c.over)).toBe(true) // no single chunk over
    expect(result.totalOver).toBe(true)
    expect(result.ok).toBe(false)
    expect(result.failures.some((f) => f.includes('total'))).toBe(true)
  })

  it('keeps the documented budget caps (CONTRIBUTING.md contract)', () => {
    expect(BUDGETS.main).toBe(520 * KB)
    expect(BUDGETS.firstLoad).toBe(1200 * KB)
    expect(BUDGETS.total).toBe(2300 * KB)
  })

  it('counts only main + vendor toward first-load by default (three/ai are lazy)', () => {
    const result = evaluate(healthyChunks())
    // 300 (main) + 280 (vendor) = 580KB; three/ai excluded
    expect(result.firstLoadBytes).toBe(580 * KB)
    expect(result.firstLoadOver).toBe(false)
  })

  it('fails when eager (first-load) JS exceeds the 1.2MB budget', () => {
    // Spread the eager weight across chunks each under its own cap (the eager app
    // under main, vendor and a statically imported ai chunk under theirs), so only
    // the first-load *sum* is what trips — proving that budget is real.
    const eager = [
      { file: 'a.js', name: 'index', isEntry: true, bytes: 200 * KB }, // main (eager app) < 520
      { file: 'b.js', name: 'vendor', isEntry: false, bytes: 450 * KB }, // < 460 vendor
      { file: 'c.js', name: 'ai', isEntry: false, bytes: 540 * KB }, // < 640 ai
    ]
    const allEager = new Set(['a.js', 'b.js', 'c.js'])
    // 200 + 450 + 540 = 1190KB, still under 1200
    expect(evaluate(eager, BUDGETS, allEager).firstLoadOver).toBe(false)

    // one more small eager chunk pushes the first-load sum past 1.2MB (the eager
    // app becomes 220KB, still well under main)
    eager.push({ file: 'd.js', name: 'shared', isEntry: false, bytes: 20 * KB })
    allEager.add('d.js')
    const result = evaluate(eager, BUDGETS, allEager)
    expect(result.chunks.every((c) => !c.over)).toBe(true) // no single chunk over its cap
    expect(result.firstLoadOver).toBe(true)
    expect(result.ok).toBe(false)
    expect(result.failures.some((f) => f.includes('first-load'))).toBe(true)
  })

  it('derives the eager set from a Vite manifest (entry + static imports, not dynamicImports)', () => {
    const manifest = {
      'index.html': {
        file: 'assets/index.js',
        name: 'index',
        isEntry: true,
        imports: ['_vendor.js'],
        dynamicImports: ['src/lazy.tsx'],
      },
      '_vendor.js': { file: 'assets/vendor.js', name: 'vendor' },
      'src/lazy.tsx': { file: 'assets/lazy.js', name: 'lazy', isDynamicEntry: true },
    }
    const eager = eagerFiles(manifest)
    expect(eager.has('assets/index.js')).toBe(true)
    expect(eager.has('assets/vendor.js')).toBe(true) // static import → eager
    expect(eager.has('assets/lazy.js')).toBe(false) // dynamic import → lazy
  })

  it('renders a markdown report with a row per chunk plus first-load and total lines', () => {
    const report = formatReport(evaluate(healthyChunks()))
    expect(report).toContain('### Bundle size budget')
    expect(report).toContain('| | chunk | category | size | budget |')
    expect(report).toContain('first load')
    expect(report).toContain('**total**')
    expect(report).toContain('Within budget')
  })
})

/* #80: the entry chunk no longer holds the eager app on its own. Rolldown hoists
   shared eager code into sibling chunks the entry statically imports (Button,
   rules, rolldown-runtime today), so `main` sums the entry with those siblings. The
   fixture mirrors that shape: a small entry file and a big shared sibling. */
describe('main is the eager app: the entry plus its static non-vendor chunks (#80)', () => {
  const manifest = (button: 'static' | 'dynamic') => ({
    'index.html': {
      file: 'assets/index.js',
      name: 'index',
      isEntry: true,
      imports: ['_vendor.js', '_rules.js', ...(button === 'static' ? ['_Button.js'] : [])],
      dynamicImports: button === 'dynamic' ? ['_Button.js'] : [],
    },
    '_vendor.js': { file: 'assets/vendor.js', name: 'vendor' },
    '_Button.js': { file: 'assets/Button.js', name: 'Button' },
    '_rules.js': { file: 'assets/rules.js', name: 'rules' },
  })
  const chunks = (buttonKB: number) => [
    { file: 'assets/index.js', name: 'index', isEntry: true, bytes: 200 * KB },
    { file: 'assets/vendor.js', name: 'vendor', isEntry: false, bytes: 400 * KB },
    { file: 'assets/Button.js', name: 'Button', isEntry: false, bytes: buttonKB * KB },
    { file: 'assets/rules.js', name: 'rules', isEntry: false, bytes: 80 * KB },
  ]
  const button = { file: 'assets/Button.js', name: 'Button', isEntry: false }

  it('rates a statically imported sibling as main, the same chunk behind a dynamic import as lazy', () => {
    expect(categorize(button, eagerFiles(manifest('static')))).toBe('main')
    expect(categorize(button, eagerFiles(manifest('dynamic')))).toBe('lazy')
    // the named families keep their own budgets even when eager
    expect(
      categorize(
        { file: 'assets/vendor.js', name: 'vendor', isEntry: false },
        eagerFiles(manifest('static'))
      )
    ).toBe('vendor')
  })

  it('fails when a static side chunk pushes the eager app past main, though the entry file is small', () => {
    const result = evaluate(chunks(250), BUDGETS, eagerFiles(manifest('static')))
    // 200 + 250 + 80 = 530KB of eager app; the entry file alone is 200KB and every
    // file sits under the 300KB lazy line, so the old per-file rating passed this
    expect(result.mainBytes).toBe(530 * KB)
    expect(result.mainOver).toBe(true)
    expect(result.ok).toBe(false)
    expect(
      result.failures.some(
        (f) => f.startsWith('main (the eager app:') && f.includes('assets/Button.js 250.0 KB')
      )
    ).toBe(true)
    expect(
      result.chunks
        .filter((c) => c.over)
        .map((c) => c.file)
        .sort()
    ).toEqual(['assets/Button.js', 'assets/index.js', 'assets/rules.js'])
  })

  it('passes the same bytes when the sibling is loaded lazily', () => {
    const result = evaluate(chunks(250), BUDGETS, eagerFiles(manifest('dynamic')))
    expect(result.mainBytes).toBe(280 * KB) // entry + rules; Button left the eager graph
    expect(result.ok).toBe(true)
    expect(result.chunks.find((c) => c.file === 'assets/Button.js')).toMatchObject({
      category: 'lazy',
      over: false,
    })
  })

  it('passes an eager app under the line and reports it as its own row', () => {
    const result = evaluate(chunks(190), BUDGETS, eagerFiles(manifest('static')))
    expect(result.mainBytes).toBe(470 * KB)
    expect(result.ok).toBe(true)
    const report = formatReport(result)
    expect(report).toContain(
      '| ✅ | **main** (entry + its static non-vendor chunks) | | **470.0 KB** | **520.0 KB** |'
    )
    expect(report).toContain('| ✅ | `assets/Button.js` | main | 190.0 KB | in main |')
  })
})

describe("the entry's preloads stay at what the app group leaves", () => {
  const runtime = 'assets/rolldown-runtime-b2.js'
  const vendor = 'assets/vendor-c3.js'
  const apps = (n: number) => Array.from({ length: n }, (_, i) => `assets/app${i}-d4.js`)
  /* a built index.html as vite writes it, the entry with a modulepreload
     link for each of `linked` */
  const html = (linked: string[]) =>
    [
      '<!doctype html><html><head>',
      '<script type="module" crossorigin src="/assets/index-a1.js"></script>',
      ...linked.map((file) => `<link rel="modulepreload" crossorigin href="/${file}">`),
      '<link rel="stylesheet" crossorigin href="/assets/app-e5.css">',
      '</head><body><div id="root"></div></body></html>',
    ].join('\n')
  /* its manifest: the entry imports the runtime, vendor and `n` app chunks
     statically, and one screen lazily */
  const manifest = (n: number) => {
    const key = (file: string) => '_' + file.slice('assets/'.length)
    const chunks = [runtime, vendor, ...apps(n)]
    return {
      'index.html': {
        file: 'assets/index-a1.js',
        isEntry: true,
        imports: chunks.map(key),
        dynamicImports: ['src/Screen.tsx'],
        css: ['assets/app-e5.css'],
      },
      'src/Screen.tsx': {
        file: 'assets/Screen-f6.js',
        isDynamicEntry: true,
        imports: [key(vendor)],
      },
      ...Object.fromEntries(chunks.map((file) => [key(file), { file }])),
    }
  }
  const scripts = (n: number) => [runtime, vendor, ...apps(n)]

  it('reads the modulepreload links by href, in order, and nothing else', () => {
    expect(entryPreloads(html(scripts(1)))).toEqual([
      '/assets/rolldown-runtime-b2.js',
      '/assets/vendor-c3.js',
      '/assets/app0-d4.js',
    ])
  })

  it('passes the three the app group leaves: runtime, vendor and app, each with its link', () => {
    expect(ENTRY_PRELOADS_MAX).toBe(3)
    expect(checkPreloads(html(scripts(1)), manifest(1))).toMatchObject({
      ok: true,
      count: 3,
      eager: scripts(1),
      unlinked: [],
      stray: [],
      line: 'entry preloads: 3 of 3',
      problems: [],
    })
  })

  it("fails when the entry's static chain splits again, naming every script (#312 alone: 21)", () => {
    const res = checkPreloads(html(scripts(19)), manifest(19))
    expect(res.ok).toBe(false)
    expect(res.count).toBe(21)
    expect(res.line).toBe('entry preloads: 21 of 3')
    expect(res.problems).toHaveLength(1)
    expect(res.problems[0]).toMatch(
      /^21 scripts load before MEW runs beside the entry, where the app group leaves 3: assets\/rolldown-runtime-b2\.js, /
    )
    expect(res.problems[0]).toContain('assets/app18-d4.js')
  })

  /* the links are the proxy; the scripts are what costs */
  it('fails a build that writes no modulepreload links, though it reads 0 of 3', () => {
    const res = checkPreloads(html([]), manifest(1))
    expect(res.line).toBe('entry preloads: 0 of 3')
    expect(res.ok).toBe(false)
    expect(res.unlinked).toEqual(scripts(1))
    expect(res.problems).toEqual([
      '3 of the 3 scripts MEW loads before it runs lack a modulepreload link, so each waits for the chunk that imports it: assets/rolldown-runtime-b2.js, assets/vendor-c3.js, assets/app0-d4.js',
    ])
  })

  it('fails when one static script has no link, and names it; a relative base reads the same', () => {
    const res = checkPreloads(html([runtime, vendor]), manifest(1))
    expect(res).toMatchObject({ ok: false, count: 2, unlinked: ['assets/app0-d4.js'] })
    const relative = html(scripts(1)).replaceAll('="/assets/', '="./assets/')
    expect(checkPreloads(relative, manifest(1)).ok).toBe(true)
  })

  /* what the gate it replaced caught, kept: more links than the app group
     leaves fail, whatever they link */
  it('fails a link to a lazy chunk beside the three, and names it: 4 of 3, as the link count failed it', () => {
    const res = checkPreloads(html([...scripts(1), 'assets/Screen-f6.js']), manifest(1))
    expect(res).toMatchObject({
      ok: false,
      count: 4,
      unlinked: [],
      stray: ['assets/Screen-f6.js'],
      line: 'entry preloads: 4 of 3',
    })
    expect(res.problems).toEqual([
      '1 of the 4 modulepreload links reaches past the scripts MEW loads before it runs, so the first load fetches it too: assets/Screen-f6.js',
    ])
  })

  it('fails a lazy link in place of a static one, though it reads 3 of 3: the script left unlinked and the link added', () => {
    const res = checkPreloads(html([runtime, vendor, 'assets/Screen-f6.js']), manifest(1))
    expect(res).toMatchObject({
      ok: false,
      count: 3,
      unlinked: ['assets/app0-d4.js'],
      stray: ['assets/Screen-f6.js'],
      line: 'entry preloads: 3 of 3',
    })
    expect(res.problems).toHaveLength(2)
  })

  it('fails a script linked twice, and names the second link', () => {
    const res = checkPreloads(html([...scripts(1), vendor]), manifest(1))
    expect(res).toMatchObject({
      ok: false,
      count: 4,
      stray: ['assets/vendor-c3.js (again)'],
    })
    expect(res.problems[0]).toMatch(/^1 of the 4 modulepreload links reaches past /)
  })
})
