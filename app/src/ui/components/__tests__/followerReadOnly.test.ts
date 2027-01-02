/* Task 77 (5826): a following tab's pages stop every tap and key before
   anything below sees it. Two things pass: what changes only this tab's view
   (data-reads, the Focus / Week switch), and a way back's chip
   (data-takes-seat), whose tap the store answers by taking the seat first. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SyntheticEvent } from 'react'
import { readOnly } from '../followerReadOnly'

/* the one DOM call the handlers make (Node has no DOM): closest() over a
   chain of elements, each with its attributes */
class El {
  readonly attrs: string[]
  readonly parent: El | null
  constructor(attrs: string[], parent: El | null = null) {
    this.attrs = attrs
    this.parent = parent
  }
  closest(sel: string): El | null {
    const names = sel.split(',').map((s) => s.trim().replace(/^\[(.*)\]$/, '$1'))
    if (this.attrs.some((a) => names.includes(a))) return this
    return this.parent?.closest(sel) ?? null
  }
}
beforeEach(() => vi.stubGlobal('Element', El))
afterEach(() => vi.unstubAllGlobals())

const event = (target: El, key?: string) =>
  ({
    target,
    key,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  }) as unknown as SyntheticEvent & {
    preventDefault: ReturnType<typeof vi.fn>
    stopPropagation: ReturnType<typeof vi.fn>
  }
const passes = (e: ReturnType<typeof event>) =>
  e.preventDefault.mock.calls.length === 0 && e.stopPropagation.mock.calls.length === 0

const log = new El(['data-follows'])
const chips = new El([], log)

describe("a following tab's pages", () => {
  it("a way back's chip takes a tap and Enter: the store takes the seat, then acts on it", () => {
    const putBack = new El(['data-takes-seat'], chips)
    const tap = event(putBack)
    readOnly.onClickCapture(tap)
    expect(passes(tap)).toBe(true)
    const enter = event(putBack, 'Enter')
    readOnly.onKeyDownCapture(enter as never)
    expect(passes(enter)).toBe(true)
  })

  it('any other chip stops there: nothing below sees the tap, and the browser does nothing with it', () => {
    const other = new El([], chips)
    const tap = event(other)
    readOnly.onClickCapture(tap)
    expect(tap.preventDefault).toHaveBeenCalled()
    expect(tap.stopPropagation).toHaveBeenCalled()
    const enter = event(other, 'Enter')
    readOnly.onKeyDownCapture(enter as never)
    expect(passes(enter)).toBe(false)
  })

  it('the Focus / Week switch still takes a tap: looking is not writing (H12)', () => {
    const tap = event(new El([], new El(['data-reads'])))
    readOnly.onClickCapture(tap)
    expect(passes(tap)).toBe(true)
  })
})
