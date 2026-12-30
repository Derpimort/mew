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
    /* the strip keeps its all-day chips from 300 px of height and its next
       line from 240 px (focus.css): both show at the minimum */
    expect(main.minHeight).toBeGreaterThanOrEqual(300)
  })

  it('an explicit dial waits at the minimum, and auto stays the strip', () => {
    const [main] = windows()
    const layout = resolveFocusLayout(main.minWidth, main.minHeight, 'dial')
    expect(layout).toMatchObject({ mode: 'panel', minimised: true, dialDeferred: true })
  })

  it('the Week has the room it was laid out for at the old minimum, and says Focus fits below it', () => {
    expect(WEEK_ROOM).toBe(1100 - 452)
    expect(weekHasRoom(WEEK_ROOM)).toBe(true)
    expect(weekHasRoom(WEEK_ROOM - 1)).toBe(false)
    const [main] = windows()
    expect(weekHasRoom(main.minWidth), 'at the new minimum the line shows').toBe(false)
    expect(WEEK_ROOM_LINE).toMatch(/Focus fits/)
    expect(WEEK_ROOM_LINE).not.toMatch(NEGATION)
  })
})
