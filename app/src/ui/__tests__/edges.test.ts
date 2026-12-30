import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/* Task 74, the owner's taste: rows are told apart by spacing or by tinted rounded
   groups, never by a line along one edge, and a chip is a 24 px tap target. This
   reads every stylesheet under src/ui and every inline style in its components.
   A single-edge border, or a line drawn as a 1-2 px element with a background,
   is allowed only on the list below, each with its reason;
   the rendered checks (24 px chips with a fill, Settings rows with no edge) are
   in scripts/shoot-overlap.mjs. */

const UI = fileURLToPath(new URL('..', import.meta.url))

const files = (dir: string, ext: RegExp): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name)
    if (d.isDirectory()) return d.name === '__tests__' ? [] : files(p, ext)
    return ext.test(d.name) ? [p] : []
  })

interface Rule {
  file: string
  selector: string
  body: string
}

/** innermost `selector { declarations }` blocks, comments removed (an @media
    wrapper is skipped by matching only blocks with no brace inside) */
function rules(file: string): Rule[] {
  const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    file: path.relative(UI, file),
    selector: m[1].trim().replace(/\s+/g, ' '),
    body: m[2],
  }))
}

const SINGLE_EDGE =
  /(?:^|;)\s*(border-(?:top|right|bottom|left)(?:-(?:width|style|color))?)\s*:\s*([^;]+)/g

/* A line drawn with a fill: an element 1-2 px tall (or wide) with a background
   and so no room for text. The single-edge check cannot see it (#290's browser
   check found two in the calendar matrix, drawn exactly this way). */
const THIN =
  /(?:^|;)\s*(?:height|width|block-size|inline-size)\s*:\s*(?:0?\.5|1|1\.5|2)px\s*(?:!important\s*)?(?:;|$)/
const FILL = /(?:^|;)\s*background(?:-color)?\s*:\s*(?!\s*(?:none|transparent)\s*(?:;|$))[^;]+/
const isLine = (body: string) => THIN.test(body) && FILL.test(body)

/** the same in a component's inline style object */
const INLINE_THIN =
  /\b(?:height|width|blockSize|inlineSize)\s*:\s*(?:0?\.5|1|1\.5|2|'(?:0?\.5|1|1\.5|2)px')\s*(?:,|$)/m
const INLINE_FILL = /\bbackground(?:Color)?\s*:/

/** a declaration that draws on one side only (a 0 / none value draws nothing) */
function singleEdges(body: string): string[] {
  return [...body.matchAll(SINGLE_EDGE)]
    .filter((m) => !/^(0(px)?|none)\s*(!important)?$/.test(m[2].trim()))
    .map((m) => `${m[1]}: ${m[2].trim()}`)
}

/* kept, each for its reason (the PR's sweep list says the same) */
const KEPT: Record<string, string> = {
  '.nxs1 .nxb-blk.optional':
    "an optional event's own marker inside its block (a tint and a 3 px accent edge), not a line between rows",
  '.nxs1 .nxb-blk.optional.private': 'the same marker in the private colour',
  '.nxs1 .nxb-blk.optional.health': 'the same marker in the health colour',
  '.nxs1 .nxb-blk.optional.rest': 'the same marker in the rest colour',
  '.nxs1 .nxb-blk.optional.done': 'the same marker, done',
  '.scrub-line': 'a line that marks a time on the week grid while you drag, not an edge of a box',
  '.aks-dot': "the key setup's step meter: each step's bar is the progress cue",
  '.aks-dot.on': 'the step meter, the current step',
  '.aks-dot.done': 'the step meter, a finished step',
  '.wk-allday':
    "the all-day lane's rule is part of its height arithmetic (allDayLane.ts LANE_RULE_PX): the time grid gives up exactly what the strip takes",
}

/** the selectors of a rule's group, one by one */
const parts = (selector: string) => selector.split(',').map((p) => p.trim())

describe('edges: rows by spacing, chips as 24 px targets', () => {
  const all = files(UI, /\.css$/).flatMap(rules)

  it('no stylesheet draws a single-edge border outside the kept list', () => {
    const found = all
      .filter((r) => !parts(r.selector).every((p) => p in KEPT))
      .flatMap((r) => singleEdges(r.body).map((d) => `${r.file}: ${r.selector} { ${d} }`))
    expect(found).toEqual([])
  })

  it('no stylesheet draws a line with a fill (1-2 px and a background) outside the kept list', () => {
    const found = all
      .filter((r) => isLine(r.body) && !parts(r.selector).every((p) => p in KEPT))
      .map((r) => `${r.file}: ${r.selector}`)
    expect(found).toEqual([])
  })

  it('no component draws a line with a fill in an inline style', () => {
    const found = files(UI, /\.tsx$/).flatMap((f) => {
      const src = readFileSync(f, 'utf8')
      return [...src.matchAll(/style=\{\{([^{}]*)\}\}/g)]
        .filter((m) => INLINE_THIN.test(m[1]) && INLINE_FILL.test(m[1]))
        .map((m) => `${path.relative(UI, f)}:${src.slice(0, m.index).split('\n').length}`)
    })
    expect(found).toEqual([])
  })

  it('every kept edge or line still exists, so the list stays true', () => {
    const drawn = new Set(
      all
        .filter((r) => singleEdges(r.body).length || isLine(r.body))
        .flatMap((r) => parts(r.selector))
    )
    expect(Object.keys(KEPT).filter((s) => !drawn.has(s))).toEqual([])
  })

  it('a Settings row draws no border at all', () => {
    const row = all.filter((r) => /(^|,\s*)\.set-row(\s*,|$|:)/.test(r.selector))
    expect(row.length).toBeGreaterThan(0)
    for (const r of row) expect(r.body).not.toMatch(/(^|;)\s*border(-[a-z]+)*\s*:/)
  })

  it('no component sets a single-edge border inline', () => {
    const found = files(UI, /\.tsx$/).flatMap((f) =>
      [
        ...readFileSync(f, 'utf8').matchAll(
          /\bborder(Top|Right|Bottom|Left)(Width|Style|Color)?\s*:/g
        ),
      ].map((m) => `${path.relative(UI, f)}: ${m[0]}`)
    )
    expect(found).toEqual([])
  })

  it('the nudge and chat chips are 24 px tall or more', () => {
    const minHeight = (selector: string) => {
      const r = all.find((x) => x.selector === selector)
      return Number(r?.body.match(/min-height:\s*(\d+(?:\.\d+)?)px/)?.[1] ?? 0)
    }
    expect(minHeight('.tui-acts .tui-btn')).toBeGreaterThanOrEqual(24)
    expect(minHeight('.stl .btn-chip')).toBeGreaterThanOrEqual(24)
  })

  it('a nudge chip outranks the app-wide button reset, which once stripped it bare', () => {
    /* `.stl button` (0,1,1) clears padding, edge and fill; a bare `.tui-btn`
       (0,1,0) lost to it, so the chip rules carry two classes or more */
    const chip = all.filter((r) => /\.tui-btn\b/.test(r.selector))
    expect(chip.length).toBeGreaterThan(0)
    for (const r of chip)
      for (const part of r.selector.split(','))
        expect((part.match(/\.[\w-]+/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })
})
