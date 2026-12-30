/* The pressed choice of a segmented control (task 74, the pattern task 92 extends):
   one primitive, Segc, both says which choice is pressed (aria-pressed on a named
   group) and shows it (one stylesheet rule: the fill and a solid ring all round).
   The ring's contrast is measured from pixels in the browser proof; this locks the
   structure: the Focus / Week switch is built on Segc and the pressed look is one
   rule shared by every look. */

import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useMew } from '../../../state/store'
import { MainPage } from '../../pages/MainPage'
import { Segc } from '../index'

/* MainPage's own markup only: the stage, the chat and the overlays render nothing here
   (they read the window, the canvas or a lazy import, none of which this test is about) */
vi.mock('../../focus/FocusView', () => ({ FocusView: () => null }))
vi.mock('../../components/WeekColumns', () => ({ WeekColumns: () => null }))
vi.mock('../../components/CompanionStage', () => ({ CompanionStage: () => null }))
vi.mock('../../components/SessionLog', () => ({ SessionLog: () => null }))
vi.mock('../../components/CommandPalette', () => ({ CommandPalette: () => null }))
vi.mock('../../components/WeeklyReview', () => ({ WeeklyReviewFromStore: () => null }))

/* the store's hook answers a server render with its INITIAL state, which would hide
   the setState below; here it reads the live state, as the browser's first paint does
   (the same seam as settingsSwitchNames.test) */
vi.mock('../../../state/store', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../state/store')>()
  const live = <T,>(selector: (state: ReturnType<typeof real.useMew.getState>) => T) =>
    selector(real.useMew.getState())
  return { ...real, useMew: Object.assign(live, real.useMew) }
})

const UI = fileURLToPath(new URL('../..', import.meta.url))

/** each segmented control in some markup: its class, its group role and name, and its
    buttons with their pressed state and class */
function controls(html: string) {
  return [...html.matchAll(/<span class="(seg2|segc)"([^>]*)>([\s\S]*?)<\/span>/g)].map(
    ([, look, attrs, inner]) => ({
      look,
      role: attrs.match(/\srole="([^"]*)"/)?.[1],
      name: attrs.match(/\saria-label="([^"]*)"/)?.[1],
      buttons: [...inner.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)].map(([, b, label]) => ({
        label,
        pressed: b.match(/\saria-pressed="([^"]*)"/)?.[1],
        on: /\sclass="on"/.test(b),
      })),
    })
  )
}

describe('the pressed choice: one primitive says it and shows it', () => {
  const { view: view0, settings: settings0 } = useMew.getState()
  afterEach(() => useMew.setState({ view: view0, settings: settings0 }))

  it('Segc in the top-bar look is a group named by its label, one button pressed and marked', () => {
    const html = renderToStaticMarkup(
      <Segc
        look="nav"
        label="View"
        value="b"
        onChange={() => {}}
        options={[
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ]}
      />
    )
    expect(html).not.toContain('aria-labelledby')
    expect(controls(html)).toEqual([
      {
        look: 'seg2',
        role: 'group',
        name: 'View',
        buttons: [
          { label: 'A', pressed: 'false', on: false },
          { label: 'B', pressed: 'true', on: true },
        ],
      },
    ])
  })

  it('the Focus / Week switch says which view is pressed, and it follows the view', () => {
    for (const view of ['focus', 'week'] as const) {
      /* a returning profile: the first-run tour (a lazy import) stays unmounted */
      useMew.setState({ view, settings: { ...settings0, hasSeenOnboarding: true } })
      const nav = controls(renderToStaticMarkup(<MainPage />)).filter((c) => c.look === 'seg2')
      expect(nav).toEqual([
        {
          look: 'seg2',
          role: 'group',
          name: 'View',
          buttons: [
            { label: 'Focus', pressed: String(view === 'focus'), on: view === 'focus' },
            { label: 'Week', pressed: String(view === 'week'), on: view === 'week' },
          ],
        },
      ])
    }
  })

  it('no component writes the top-bar segmented control by hand', () => {
    const tsx = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
        const p = path.join(dir, d.name)
        if (d.isDirectory()) return d.name === '__tests__' ? [] : tsx(p)
        return d.name.endsWith('.tsx') ? [p] : []
      })
    const byHand = tsx(UI)
      .filter((f) => !f.endsWith(path.join('primitives', 'index.tsx')))
      .filter((f) => /className=["'{`]*seg2\b/.test(readFileSync(f, 'utf8')))
      .map((f) => path.relative(UI, f))
    expect(byHand).toEqual([])
  })

  it('the pressed look is one stylesheet rule, the same for both looks, with a ring all round', () => {
    const css = readFileSync(path.join(UI, 'primitives', 'primitives.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      ''
    )
    const pressed = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .map((m) => ({ parts: m[1].split(',').map((p) => p.trim()), body: m[2] }))
      .filter((r) => r.parts.some((p) => /\.seg(2|c)\b.*\.on\b/.test(p)))
    expect(pressed.map((r) => r.parts)).toEqual([['.seg2 .on', '.segc .on']])
    expect(pressed[0].body).toMatch(/box-shadow:\s*inset 0 0 0 1\.5px var\(--ice\)/)
  })
})
