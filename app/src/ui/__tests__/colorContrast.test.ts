import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  AA_LARGE_UI,
  AA_TEXT,
  auditPetWhite,
  contrastRatio,
  parseHex,
  PET_LIGHT_ACCENTS,
  PET_WHITE_NEUTRAL,
  petWhiteContrastPairs,
  ratioToFixed,
  relativeLuminance,
  type PetName,
} from '../colorContrast'

/* The Pet White WCAG 2.2 §1.4.3 audit, enforced. Three jobs:
   1. the contrast math matches the WCAG/WebAIM reference values,
   2. every Pet White token clears its bar (the audit can't regress),
   3. the documented token table in colorContrast.ts still matches tokens.css
      (the audit can't silently drift from what actually ships). */

describe('relativeLuminance — WCAG 2.2 reference points', () => {
  it('black is 0, white is 1', () => {
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 6)
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 6)
  })

  it('uses the 0.2126/0.7152/0.0722 channel weights (green dominates)', () => {
    const r = relativeLuminance('#ff0000')
    const g = relativeLuminance('#00ff00')
    const b = relativeLuminance('#0000ff')
    expect(g).toBeGreaterThan(r)
    expect(r).toBeGreaterThan(b)
    // pure green luminance is the green weight exactly
    expect(g).toBeCloseTo(0.7152, 4)
  })
})

describe('contrastRatio — WCAG 2.2 reference points', () => {
  it('black on white is the maximum 21:1', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 2)
  })

  it('a color against itself is 1:1', () => {
    expect(contrastRatio('#766a58', '#766a58')).toBeCloseTo(1, 6)
  })

  it('is order-independent', () => {
    expect(contrastRatio('#1b160d', '#fdfbf6')).toBeCloseTo(contrastRatio('#fdfbf6', '#1b160d'), 10)
  })

  it('matches WebAIM for a known pair (#777 on #fff ≈ 4.48)', () => {
    // WebAIM's canonical "fails AA by a hair" example
    expect(ratioToFixed(contrastRatio('#777777', '#ffffff'))).toBe('4.48')
  })
})

describe('parseHex', () => {
  it('reads 6-digit and 3-digit hex, with or without #', () => {
    expect(parseHex('#fdfbf6')).toEqual({ r: 253, g: 251, b: 246 })
    expect(parseHex('fff')).toEqual({ r: 255, g: 255, b: 255 })
    expect(parseHex('#abc')).toEqual({ r: 170, g: 187, b: 204 })
  })

  it('throws on a malformed color (loud, not silently wrong)', () => {
    expect(() => parseHex('#12345')).toThrow()
    expect(() => parseHex('not-a-color')).toThrow()
  })
})

describe('Pet White token audit — every pair clears WCAG AA (1.4.3)', () => {
  const results = auditPetWhite()

  it('audits the full surface × token matrix (sanity: non-empty)', () => {
    // 3 neutrals × 3 surfaces + 5 pets × (2 accents × 3 surfaces + 2 fills)
    expect(results).toHaveLength(9 + 5 * 8)
  })

  it.each(results.map((r) => [r.label, r] as const))('%s clears its bar', (_label, r) => {
    expect(r.passes, `${r.label}: ${ratioToFixed(r.ratio)}:1 < required ${r.min}:1`).toBe(true)
  })

  it('secondary text (muted) clears the 4.5:1 body-text bar on the worst surface', () => {
    // panel (cream) is the darkest light surface — the hardest case for text
    expect(contrastRatio(PET_WHITE_NEUTRAL.muted, '#f6f1e8')).toBeGreaterThanOrEqual(AA_TEXT)
  })

  it('tertiary text (faint) clears 3:1 yet stays lighter than muted (tiers intact)', () => {
    expect(contrastRatio(PET_WHITE_NEUTRAL.faint, '#f6f1e8')).toBeGreaterThanOrEqual(AA_LARGE_UI)
    // faint must remain the *lighter* tier — a higher luminance than muted
    expect(relativeLuminance(PET_WHITE_NEUTRAL.faint)).toBeGreaterThan(
      relativeLuminance(PET_WHITE_NEUTRAL.muted)
    )
  })

  it('every pet accent works both as text and as a white-on-fill button', () => {
    for (const pet of Object.keys(PET_LIGHT_ACCENTS) as PetName[]) {
      const { pal, pbl } = PET_LIGHT_ACCENTS[pet]
      // as text on the worst surface (panel)
      expect(contrastRatio(pal, '#f6f1e8')).toBeGreaterThanOrEqual(AA_TEXT)
      expect(contrastRatio(pbl, '#f6f1e8')).toBeGreaterThanOrEqual(AA_TEXT)
      // as a fill carrying white --on-acc text
      expect(contrastRatio('#ffffff', pal)).toBeGreaterThanOrEqual(AA_TEXT)
      expect(contrastRatio('#ffffff', pbl)).toBeGreaterThanOrEqual(AA_TEXT)
    }
  })
})

describe('audit fidelity — the documented table matches tokens.css', () => {
  // read the real stylesheet so the reference table can never silently drift
  const cssPath = fileURLToPath(new URL('../tokens.css', import.meta.url))
  const css = readFileSync(cssPath, 'utf8')

  const readVar = (scope: string, name: string): string => {
    // find the rule block for `scope`, then the variable inside it
    const block = new RegExp(`${scope.replace(/[.[\]'=]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)
    expect(block, `rule not found: ${scope}`).toBeTruthy()
    const m = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,6})`).exec(block![1])
    expect(m, `${name} not found in ${scope}`).toBeTruthy()
    return m![1].toLowerCase()
  }

  it('--faint in .sys--light equals PET_WHITE_NEUTRAL.faint', () => {
    expect(readVar('.nx.sys.sys--light', '--faint')).toBe(PET_WHITE_NEUTRAL.faint)
  })

  it.each(Object.keys(PET_LIGHT_ACCENTS) as PetName[])(
    '%s --pal/--pbl in tokens.css equal PET_LIGHT_ACCENTS',
    (pet) => {
      const scope = `.nx.sys[data-pet='${pet}']`
      expect(readVar(scope, '--pal')).toBe(PET_LIGHT_ACCENTS[pet].pal)
      expect(readVar(scope, '--pbl')).toBe(PET_LIGHT_ACCENTS[pet].pbl)
    }
  )
})

describe('petWhiteContrastPairs — shape of the documented audit', () => {
  it('labels every pair and tags it with a real WCAG bar', () => {
    for (const p of petWhiteContrastPairs()) {
      expect(p.label.length).toBeGreaterThan(0)
      expect([AA_TEXT, AA_LARGE_UI]).toContain(p.min)
    }
  })
})

/* PLANNER slice 1b: the drag cue "lands with a note", read from the shipped
   stylesheets and resolved per theme and per pet, so a token swap in either
   file is audited, not assumed. The noted ghost is drawn at its own opacity
   over the grid surface: its words must clear the text bar on its face, and
   its edge the UI bar against the --bg halo that sets it off a block in the
   same accent (as the noted block's ring is set off by a --bg gap). */
describe('the drag cue "lands with a note" reads in both themes', () => {
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
  const tokens = read('../tokens.css')
  const components = read('../components/components.css')
  const body = (css: string, selector: string): string => {
    const at = css.indexOf(`${selector} {`)
    expect(at, `rule not found: ${selector}`).toBeGreaterThanOrEqual(0)
    return css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
  }
  const decls = (b: string): Record<string, string> =>
    Object.fromEntries([...b.matchAll(/([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
  type Rgba = { r: number; g: number; b: number; a: number }
  /* a value as it paints: var() chains through the theme, then the pet */
  const resolve = (value: string, scopes: Record<string, string>[]): Rgba => {
    const look = (name: string): string => {
      const hit = scopes.find((s) => s[name] !== undefined)?.[name]
      expect(hit, `${name} unresolved`).toBeDefined()
      return hit!
    }
    const v = value.trim()
    const ref = /^var\((--[\w-]+)\)$/.exec(v)
    if (ref) return resolve(look(ref[1]), scopes)
    const rgba = /^rgba\(var\((--[\w-]+)\),\s*([\d.]+)\)$/.exec(v)
    if (rgba) {
      const [r, g, b] = look(rgba[1])
        .split(',')
        .map((n) => Number(n.trim()))
      return { r, g, b, a: Number(rgba[2]) }
    }
    return { ...parseHex(v), a: 1 }
  }
  const over = (fg: Rgba, bg: Rgba, alpha = fg.a): Rgba => ({
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
    a: 1,
  })
  const themes = {
    carbon: decls(body(tokens, '.nx.sys')),
    'pet white': decls(body(tokens, '.nx.sys.sys--light')),
  }
  const ghost = decls(body(components, '.wk-ghost.noted'))
  const ring = /0 0 0 [\d.]+px (var\(--[\w-]+\)),\s*0 0 0 [\d.]+px (var\(--[\w-]+\))/.exec(
    decls(body(components, '.nxs1 .nxb-blk.noted'))['box-shadow']
  )
  const halo = /^0 0 0 [\d.]+px (var\(--[\w-]+\))/.exec(ghost['box-shadow'] ?? '')
  const cases = (Object.keys(themes) as (keyof typeof themes)[]).flatMap((theme) =>
    (Object.keys(PET_LIGHT_ACCENTS) as PetName[]).map((pet) => [theme, pet] as const)
  )

  it('the rules paint from the theme tokens, at an opacity that carries the words', () => {
    expect(ghost.color).toBe('var(--ink)')
    expect(ghost['border-color']).toBe('var(--gold)')
    expect(Number(ghost.opacity)).toBeGreaterThanOrEqual(0.85)
    expect(ring, 'the noted ring is a --bg gap, then the accent').not.toBeNull()
    expect(ring![1]).toBe('var(--bg)')
    expect(halo, 'the noted ghost is set off by a --bg halo').not.toBeNull()
    expect(halo![1]).toBe('var(--bg)')
  })

  it.each(cases)('%s, %s: words ≥ 4.5:1 on the face; edge and ring ≥ 3:1', (theme, pet) => {
    const scopes = [themes[theme], decls(body(tokens, `.nx.sys[data-pet='${pet}']`))]
    const opacity = Number(ghost.opacity)
    for (const surface of ['--bg', '--panel']) {
      const ground = resolve(`var(${surface})`, scopes)
      const fill = over(resolve(ghost.background, scopes), ground)
      const words = over(resolve(ghost.color, scopes), ground, opacity)
      const face = over(fill, ground, opacity)
      const edge = over(resolve(ghost['border-color'], scopes), ground, opacity)
      expect(contrastRatio(words, face), `${surface} words`).toBeGreaterThanOrEqual(AA_TEXT)
      expect(contrastRatio(edge, ground), `${surface} edge`).toBeGreaterThanOrEqual(AA_LARGE_UI)
      expect(contrastRatio(edge, face), `${surface} edge on its face`).toBeGreaterThanOrEqual(
        AA_LARGE_UI
      )
    }
    const haloColor = resolve(halo![1], scopes)
    expect(
      contrastRatio(over(resolve(ghost['border-color'], scopes), haloColor, opacity), haloColor),
      'edge on its halo'
    ).toBeGreaterThanOrEqual(AA_LARGE_UI)
    const gap = resolve(ring![1], scopes)
    expect(contrastRatio(resolve(ring![2], scopes), gap)).toBeGreaterThanOrEqual(AA_LARGE_UI)
  })

  /* the 'with a note' chip (it sits outside the ghost, over whatever is
     there) and the neighbour's outline drawn above the ghost's face */
  const chip = decls(body(components, '.wk-ghost-chip'))
  const above = decls(body(components, '.nxs1 .nxb-blk.noted::after'))

  it('the chip and the outline above the ghost paint from the same audited tokens', () => {
    expect([chip.color, chip.background]).toEqual(['var(--ink)', 'var(--panel)'])
    expect(chip.border).toBe('1px solid var(--gold)')
    expect(Number(chip['z-index'])).toBeGreaterThan(Number(above['z-index']))
    expect(Number(above['z-index'])).toBeGreaterThan(25) // the ghost's own layer
    expect(above.border).toBe('1.5px dashed var(--gold)')
  })

  it.each(cases)('%s, %s: chip words ≥ 4.5:1; its edge and the outline ≥ 3:1', (theme, pet) => {
    const scopes = [themes[theme], decls(body(tokens, `.nx.sys[data-pet='${pet}']`))]
    const face = resolve(chip.background, scopes)
    const gold = resolve('var(--gold)', scopes)
    expect(contrastRatio(resolve(chip.color, scopes), face)).toBeGreaterThanOrEqual(AA_TEXT)
    expect(contrastRatio(gold, face), 'chip edge on its face').toBeGreaterThanOrEqual(AA_LARGE_UI)
    for (const surface of ['--bg', '--panel'])
      expect(
        contrastRatio(gold, resolve(`var(${surface})`, scopes)),
        `chip edge on ${surface}`
      ).toBeGreaterThanOrEqual(AA_LARGE_UI)
    /* the outline crosses the ghost's face, as it paints at its opacity */
    const opacity = Number(ghost.opacity)
    for (const surface of ['--bg', '--panel']) {
      const ground = resolve(`var(${surface})`, scopes)
      const ghostFace = over(over(resolve(ghost.background, scopes), ground), ground, opacity)
      expect(
        contrastRatio(gold, ghostFace),
        `outline over the ghost on ${surface}`
      ).toBeGreaterThanOrEqual(AA_LARGE_UI)
    }
  })
})

describe('MEMORY S6: the memory card’s words on a tint read 4.5:1 in both themes', () => {
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
  const tokens = read('../tokens.css')
  const components = read('../components/components.css')
  const console_ = read('../components/MemoryConsole.tsx')
  const body = (css: string, selector: string): string => {
    const at = css.indexOf(`${selector} {`)
    expect(at, `rule not found: ${selector}`).toBeGreaterThanOrEqual(0)
    return css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
  }
  const decls = (b: string): Record<string, string> =>
    Object.fromEntries(
      [...b.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([\w-]+):\s*([^;]+);/g)].map((m) => [
        m[1],
        m[2].trim(),
      ])
    )
  type Rgba = { r: number; g: number; b: number; a: number }
  const mix = (a: Rgba, b: Rgba, p: number): Rgba => ({
    r: a.r * p + b.r * (1 - p),
    g: a.g * p + b.g * (1 - p),
    b: a.b * p + b.b * (1 - p),
    a: 1,
  })
  /* a value as it paints: var() through the card, the theme, then the pet;
     color-mix(in srgb, …) as the browser mixes it */
  const resolve = (value: string, scopes: Record<string, string>[]): Rgba => {
    const look = (name: string): string => {
      const hit = scopes.find((s) => s[name] !== undefined)?.[name]
      expect(hit, `${name} unresolved`).toBeDefined()
      return hit!
    }
    const v = value.trim()
    const ref = /^var\((--[\w-]+)\)$/.exec(v)
    if (ref) return resolve(look(ref[1]), scopes)
    const mixed =
      /^color-mix\(in srgb,\s*(var\(--[\w-]+\))\s+([\d.]+)%,\s*(var\(--[\w-]+\))\)$/.exec(v)
    if (mixed)
      return mix(resolve(mixed[1], scopes), resolve(mixed[3], scopes), Number(mixed[2]) / 100)
    const rgba = /^rgba\(var\((--[\w-]+)\),\s*([\d.]+)\)$/.exec(v)
    if (rgba) {
      const [r, g, b] = look(rgba[1])
        .split(',')
        .map((n) => Number(n.trim()))
      return { r, g, b, a: Number(rgba[2]) }
    }
    return { ...parseHex(v), a: 1 }
  }
  const over = (fg: Rgba, bg: Rgba): Rgba => mix({ ...fg, a: 1 }, bg, fg.a)
  const themes = {
    carbon: [
      decls(body(components, ".set-card[data-card='memory']")),
      decls(body(tokens, '.nx.sys')),
    ],
    'pet white': [
      decls(body(components, ".sys--light .set-card[data-card='memory']")),
      decls(body(tokens, '.nx.sys.sys--light')),
    ],
  }
  const cases = (Object.keys(themes) as (keyof typeof themes)[]).flatMap((theme) =>
    (Object.keys(PET_LIGHT_ACCENTS) as PetName[]).map((pet) => [theme, pet] as const)
  )
  /* what the card paints: each chip's words on its tint, and a kept row's
     words, date and button on the row's tint */
  const pairs: [string, string, string][] = [
    ['teal chip', 'var(--mem-teal)', 'var(--teal-soft)'],
    ['ice chip', 'var(--mem-ice)', 'var(--ice-soft)'],
    ['gold chip', 'var(--mem-gold)', 'var(--gold-soft)'],
    ['kept rule', 'var(--ink)', 'var(--ice-soft)'],
    ['kept date', 'var(--mem-muted)', 'var(--ice-soft)'],
    ['bring it back', 'var(--mem-gold)', 'var(--ice-soft)'],
  ]

  it('the card paints those words from the --mem-* tokens', () => {
    for (const tone of ['teal', 'ice', 'gold'])
      expect(console_).toContain(`background: 'var(--${tone}-soft)', color: 'var(--mem-${tone})'`)
    expect(console_).toContain("color: 'var(--mem-muted)'")
    expect(console_).toContain("color: 'var(--mem-gold)', marginLeft: 'auto'")
  })

  it.each(cases)('%s, %s', (theme, pet) => {
    const scopes = [...themes[theme], decls(body(tokens, `.nx.sys[data-pet='${pet}']`))]
    /* the card is a gradient from --panel2 to --panel */
    for (const surface of ['--panel2', '--panel']) {
      const ground = resolve(`var(${surface})`, scopes)
      for (const [what, words, tint] of pairs)
        expect(
          contrastRatio(resolve(words, scopes), over(resolve(tint, scopes), ground)),
          `${what} on ${surface}`
        ).toBeGreaterThanOrEqual(AA_TEXT)
    }
  })
})
