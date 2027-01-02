/* #80 headroom: the boot curtain joins its classes with clsx alone, which keeps
   tailwind-merge (~26 KB) off the first-load path. That is only safe while
   every class set MEW renders there is conflict-free, so a merge would leave
   it untouched. Rendered headlessly with the props App.tsx passes (keep them
   in step), and on both sides of hydration. No jsdom.

   PERF 26: the curtain moves in CSS (preloader.css), not Motion, so nothing
   on the first screen needs Motion's animation features or AnimatePresence.
   Its frames are the ones Motion drew: the same curve, durations and delays
   (the last tests here; scripts/shoot-curtain.mjs reads them in a browser). */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { twMerge } from 'tailwind-merge'
import Preloader from '../preloader'

/** App.tsx's boot curtain, prop for prop */
const render = (loading: boolean) =>
  renderToStaticMarkup(
    <Preloader
      loading={loading}
      position="fixed"
      duration={600}
      zIndex={300}
      bgColor="var(--bg)"
      loadingText="MEW"
      textClassName="!text-[var(--ink)] !font-mono !text-2xl !font-bold tracking-[0.28em]"
      respectReducedMotion
      ariaLabel="MEW loading"
    >
      <main>app</main>
    </Preloader>
  )

const classSets = (html: string) =>
  [...html.matchAll(/\sclass="([^"]*)"/g)].map((m) => m[1].replaceAll('&amp;', '&'))

describe('the boot curtain’s classes need no merge (#80 headroom)', () => {
  it('while loading: every class set, the MEW text included, is already what a merge would give', () => {
    const sets = classSets(render(true))
    expect(sets).toContain(
      'mew-curtain-letter text-4xl font-bold !text-[var(--ink)] !font-mono !text-2xl !font-bold tracking-[0.28em]'
    )
    expect(sets.length).toBeGreaterThanOrEqual(5)
    for (const set of sets) expect(twMerge(set), set).toBe(set)
  })

  it('once hydrated: the wrapper and the app’s own box need no merge either', () => {
    const sets = classSets(render(false))
    expect(sets).toEqual(['relative w-full h-full', 'w-full h-full'])
    for (const set of sets) expect(twMerge(set), set).toBe(set)
  })

  it('the curtain imports neither tailwind-merge nor Motion: React, clsx and its own stylesheet', () => {
    const src = readFileSync(new URL('../preloader.tsx', import.meta.url), 'utf8')
    const imports = [...src.matchAll(/^import[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1])
    expect(imports).toEqual(['react', 'clsx', './preloader.css'])
  })
})

describe('PERF 26: the curtain’s frames are the ones Motion drew', () => {
  /** preloader.css with its whitespace folded, so a rule reads as one line */
  const css = () =>
    readFileSync(new URL('../preloader.css', import.meta.url), 'utf8').replace(/\s+/g, ' ')
  const EASE = 'cubic-bezier(0.65, 0, 0.35, 1)'

  it('each letter enters over 0.6 s, 0.1 s after the one before, from faint and blurred to sharp', () => {
    const html = render(true)
    expect(html).toMatch(/>M<\/span>.*>E<\/span>.*>W<\/span>/)
    expect([...html.matchAll(/style="--i:(\d)"/g)].map((m) => m[1])).toEqual(['0', '1', '2'])
    expect(css()).toContain(
      '@keyframes mew-curtain-in { from { opacity: 0.01; filter: blur(10px); } to { opacity: 1; filter: blur(0px); } }'
    )
    expect(css()).toContain(
      `.mew-curtain .mew-curtain-letter { animation: mew-curtain-in 0.6s ${EASE} calc(var(--i) * 0.1s) both !important; }`
    )
  })

  it('it wipes right over 0.8 s, or fades over 0.3 s with reduced motion, on the same curve', () => {
    expect(css()).toContain('@keyframes mew-curtain-wipe { to { transform: translateX(100%); } }')
    expect(css()).toContain('@keyframes mew-curtain-fade { to { opacity: 0; } }')
    expect(css()).toContain(
      `.mew-curtain .mew-curtain-panel.is-leaving { animation: mew-curtain-wipe 0.8s ${EASE} both !important; }`
    )
    expect(css()).toContain(
      `.mew-curtain .mew-curtain-panel.is-fading { animation: mew-curtain-fade 0.3s ${EASE} both !important; }`
    )
  })
})
