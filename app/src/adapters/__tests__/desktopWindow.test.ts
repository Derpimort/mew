/* Task 69: the desktop window goes down to what the layouts hold. These read
   tauri.conf.json itself (a mock would miss a hand-edit) beside the CSP's
   reader (csp.test.ts). The minimum is the Focus view's own (FOCUS_HOLDS,
   VIEW 4's proof at 520×360), where auto draws the minimised panel strip; the
   Week on a narrower stage than it was laid out for says Focus fits
   (weekRoom.ts). */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FOCUS_HOLDS, resolveFocusLayout } from '../../ui/focus/focusLayout'
import { WEEK_ROOM, WEEK_ROOM_LINE, weekHasRoom } from '../../ui/pages/weekRoom'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

const here = dirname(fileURLToPath(import.meta.url)) // app/src/adapters/__tests__
const REPO = resolve(here, '../../../..')
const TAURI_CONF = resolve(REPO, 'desktop/src-tauri/tauri.conf.json')

const FOCUS_CSS = resolve(here, '../../ui/focus/focus.css')
const WEEK_COLUMNS = resolve(here, '../../ui/components/WeekColumns.tsx')

/* the heights at or under which the minimised strip drops a part (focus.css's
   max-height queries), each with the part it drops */
const stripDrops = (): { atOrUnder: number; part: string }[] =>
  [
    ...readFileSync(FOCUS_CSS, 'utf8').matchAll(
      /@media \(max-height: (\d+)px\) \{\s*\.focus-view\[data-minimised='true'\] (\.[\w-]+)/g
    ),
  ].map((m) => ({ atOrUnder: Number(m[1]), part: m[2] }))

type Window = { width: number; height: number; minWidth: number; minHeight: number }
const windows = (): Window[] =>
  (JSON.parse(readFileSync(TAURI_CONF, 'utf8')) as { app: { windows: Window[] } }).app.windows

describe('task 69: the desktop window', () => {
  it('has one window, opening at 1440×900', () => {
    expect(windows()).toHaveLength(1)
    expect(windows()[0]).toMatchObject({ width: 1440, height: 900 })
  })

  it('goes down to the Focus view’s minimum, 520×360', () => {
    const [main] = windows()
    expect({ width: main.minWidth, height: main.minHeight }).toEqual(FOCUS_HOLDS)
    expect(FOCUS_HOLDS).toEqual({ width: 520, height: 360 })
  })

  it('at its minimum, auto draws the minimised strip, which holds there', () => {
    const [main] = windows()
    /* under 860 px the chat column folds, so the stage is the whole window */
    const layout = resolveFocusLayout(main.minWidth, main.minHeight, 'auto')
    expect(layout).toMatchObject({ mode: 'panel', minimised: true })
    /* the strip drops its all-day chips, then its next line, as the window
       gets shorter (focus.css, read here so a moved breakpoint is seen):
       both show at the minimum */
    const drops = stripDrops()
    expect(drops.map((d) => d.part).toSorted()).toEqual(['.focus-allday', '.focus-now-next'])
    for (const { atOrUnder, part } of drops)
      expect(main.minHeight, `${part} shows at the minimum`).toBeGreaterThan(atOrUnder)
  })

  it('an explicit dial waits at the minimum, and auto stays the strip', () => {
    const [main] = windows()
    const layout = resolveFocusLayout(main.minWidth, main.minHeight, 'dial')
    expect(layout).toMatchObject({ mode: 'panel', minimised: true, dialDeferred: true })
  })

  it('the Week gives way to its line on any stage that would cut its block: at 746 px the line shows, at 747 it does not', () => {
    /* the week block is 730 px wide (WeekColumns' .nxs1), and the stage scrolls
       up and down: where its scrollbar takes room (17 px, not an overlay), a
       narrower stage would cut the block on both sides, hour labels first
       (task 294: there the line shows in the Week's place) */
    expect(weekHasRoom(700), 'a 700 px stage: the line shows').toBe(false)
    expect(weekHasRoom(746), 'a 746 px stage would cut the block by its scrollbar').toBe(false)
    expect(weekHasRoom(747), 'a 747 px stage holds the block and a scrollbar: no line').toBe(true)
    const [main] = windows()
    expect(weekHasRoom(main.minWidth), 'at the new minimum the line shows').toBe(false)
    expect(WEEK_ROOM_LINE).toMatch(/Focus fits/)
    expect(WEEK_ROOM_LINE).not.toMatch(NEGATION)
  })

  it('the week block and the room the line reads are one number', () => {
    /* WeekColumns sets the block's width from the constant weekRoom reads
       (WEEK_W), so the two cannot drift apart */
    const width = readFileSync(WEEK_COLUMNS, 'utf8').match(
      /className="nxs1"\s*style=\{\{ width: ([\w.]+)/
    )?.[1]
    expect(width, "the .nxs1 block's width").toBe('WEEK_W')
    expect(WEEK_ROOM, "the room is the block and a scrollbar's 17 px").toBe(730 + 17)
  })
})
