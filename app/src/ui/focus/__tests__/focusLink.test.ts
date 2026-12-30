import { beforeEach, describe, expect, it, vi } from 'vitest'
import { crossDaySpan } from '../../components/orbitGeometry'
import { clearFocusLit, getFocusLinkSnapshot, setFocusLit, subscribeFocusLink } from '../focusLink'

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
