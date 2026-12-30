import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { crossDaySpan } from '../../components/orbitGeometry'
import {
  clearFocusLit,
  getFocusLinkSnapshot,
  LET_GO_MS,
  letGoFocusLit,
  setFocusLit,
  subscribeFocusLink,
  type FocusLit,
} from '../focusLink'

beforeEach(() => clearFocusLit())

describe('Focus link store', () => {
  it('links a row to its arc and clears on leave', () => {
    setFocusLit('work-1', 'row', 'pointer')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'work-1', source: 'row' })
    clearFocusLit('work-1', 'row', 'pointer')
    expect(getFocusLinkSnapshot().lit).toBeNull()
  })

  it('links an arc to its row and supports keyboard focus', () => {
    setFocusLit('work-2', 'dial', 'focused')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'work-2', source: 'dial' })
    clearFocusLit('work-2', 'dial', 'focused')
    expect(getFocusLinkSnapshot().lit).toBeNull()
  })

  it('does not clear a newer selection or a different source', () => {
    setFocusLit('work-1', 'row', 'pointer')
    setFocusLit('work-2', 'dial', 'pointer')
    clearFocusLit('work-1', 'row', 'pointer')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'work-2', source: 'dial' })
    clearFocusLit('work-2', 'row', 'pointer')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'work-2', source: 'dial' })
  })

  it('a hover over another arc and away keeps the keyboard-focused arc lit', () => {
    setFocusLit('arc-y', 'dial', 'focused')
    setFocusLit('arc-x', 'dial', 'pointer')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'arc-x', source: 'dial' })
    clearFocusLit('arc-x', 'dial', 'pointer')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'arc-y', source: 'dial' })
    expect(getFocusLinkSnapshot().pointer).toBeNull()
  })

  it('a pointer leave never clears the focused slot, even for the same id', () => {
    setFocusLit('arc-y', 'dial', 'focused')
    setFocusLit('arc-y', 'dial', 'pointer')
    clearFocusLit('arc-y', 'dial', 'pointer')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'arc-y', source: 'dial' })
    clearFocusLit('arc-y', 'dial', 'focused')
    expect(getFocusLinkSnapshot().lit).toBeNull()
  })

  it('blur while hovering keeps the hover; leaving then clears all', () => {
    setFocusLit('row-1', 'row', 'focused')
    setFocusLit('arc-x', 'dial', 'pointer')
    clearFocusLit('row-1', 'row', 'focused')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'arc-x', source: 'dial' })
    clearFocusLit(undefined, 'dial', 'pointer')
    expect(getFocusLinkSnapshot().lit).toBeNull()
  })

  it('Escape lets go of an item in both slots, and leaves another item alone', () => {
    setFocusLit('arc-y', 'dial', 'focused')
    setFocusLit('arc-y', 'dial', 'pointer')
    clearFocusLit('arc-y', 'dial')
    expect(getFocusLinkSnapshot().lit).toBeNull()
    setFocusLit('row-1', 'row', 'focused')
    clearFocusLit('arc-y', 'dial')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'row-1', source: 'row' })
  })

  it('notifies only when a slot changes', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeFocusLink(listener)
    setFocusLit('arc-y', 'dial', 'focused')
    setFocusLit('arc-y', 'dial', 'focused')
    clearFocusLit('arc-x', 'dial', 'pointer')
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('keeps the same id for a block whose drawn arc stops at midnight', () => {
    const span = crossDaySpan(23 * 60, 60)
    expect(span).toMatchObject({ drawEnd: 1440, continuesAfter: true, endLabelMin: 60 })
    const listener = vi.fn()
    const unsubscribe = subscribeFocusLink(listener)
    setFocusLit('overnight-offscreen', 'dial', 'pointer')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'overnight-offscreen', source: 'dial' })
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    setFocusLit('another-row', 'row', 'pointer')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('a pointer that leaves an item lets go a beat late (task 36, A3)', () => {
  let seen: (FocusLit | null)[]
  let unsubscribe: () => void
  beforeEach(() => {
    vi.useFakeTimers()
    seen = []
    unsubscribe = subscribeFocusLink((state) => seen.push(state.lit))
  })
  afterEach(() => {
    unsubscribe()
    clearFocusLit()
    vi.useRealTimers()
  })

  it('leave arc A, reach arc B inside the let-go: something is lit the whole way', () => {
    setFocusLit('arc-a', 'dial', 'pointer')
    letGoFocusLit('arc-a', 'dial')
    vi.advanceTimersByTime(LET_GO_MS - 1)
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'arc-a', source: 'dial' })
    setFocusLit('arc-b', 'dial', 'pointer')
    vi.advanceTimersByTime(LET_GO_MS * 4)
    expect(seen).toEqual([
      { id: 'arc-a', source: 'dial' },
      { id: 'arc-b', source: 'dial' },
    ])
    expect(seen).not.toContain(null)
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'arc-b', source: 'dial' })
  })

  it('leave arc A and wait: it lets go once, at the let-go, and never again', () => {
    setFocusLit('arc-a', 'dial', 'pointer')
    letGoFocusLit('arc-a', 'dial')
    vi.advanceTimersByTime(LET_GO_MS - 1)
    expect(getFocusLinkSnapshot().lit).not.toBeNull()
    vi.advanceTimersByTime(1)
    expect(getFocusLinkSnapshot().lit).toBeNull()
    vi.advanceTimersByTime(LET_GO_MS * 4)
    expect(seen).toEqual([{ id: 'arc-a', source: 'dial' }, null])
  })

  it('a row lets go the same way, and an arc reached from it takes over at once', () => {
    setFocusLit('row-1', 'row', 'pointer')
    letGoFocusLit('row-1', 'row')
    setFocusLit('row-1', 'dial', 'pointer')
    vi.advanceTimersByTime(LET_GO_MS * 2)
    expect(seen).toEqual([
      { id: 'row-1', source: 'row' },
      { id: 'row-1', source: 'dial' },
    ])
  })

  it('coming back to the item it left keeps it lit, with nothing published', () => {
    setFocusLit('arc-a', 'dial', 'pointer')
    letGoFocusLit('arc-a', 'dial')
    vi.advanceTimersByTime(LET_GO_MS / 2)
    setFocusLit('arc-a', 'dial', 'pointer')
    vi.advanceTimersByTime(LET_GO_MS * 4)
    expect(seen).toEqual([{ id: 'arc-a', source: 'dial' }])
  })

  it('a let-go for an item the pointer has already left behind does nothing', () => {
    setFocusLit('arc-a', 'dial', 'pointer')
    setFocusLit('arc-b', 'dial', 'pointer')
    letGoFocusLit('arc-a', 'dial')
    vi.advanceTimersByTime(LET_GO_MS * 4)
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'arc-b', source: 'dial' })
  })

  it('past the let-go the keyboard-focused item shows again', () => {
    setFocusLit('arc-y', 'dial', 'focused')
    setFocusLit('arc-x', 'dial', 'pointer')
    letGoFocusLit('arc-x', 'dial')
    vi.advanceTimersByTime(LET_GO_MS)
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'arc-y', source: 'dial' })
    expect(getFocusLinkSnapshot().pointer).toBeNull()
  })

  it('Escape inside the let-go clears at once, and the let-go does not fire later', () => {
    setFocusLit('arc-a', 'dial', 'pointer')
    letGoFocusLit('arc-a', 'dial')
    clearFocusLit('arc-a', 'dial')
    expect(getFocusLinkSnapshot().lit).toBeNull()
    setFocusLit('arc-b', 'dial', 'focused')
    vi.advanceTimersByTime(LET_GO_MS * 4)
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'arc-b', source: 'dial' })
  })

  it('a badge leave (no id) lets go of whatever dial item the pointer holds', () => {
    setFocusLit('badge-1', 'dial', 'pointer')
    letGoFocusLit(undefined, 'dial')
    vi.advanceTimersByTime(LET_GO_MS)
    expect(getFocusLinkSnapshot().lit).toBeNull()
  })
})
