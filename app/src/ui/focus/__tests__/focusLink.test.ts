import { beforeEach, describe, expect, it, vi } from 'vitest'
import { crossDaySpan } from '../../components/orbitGeometry'
import { clearFocusLit, getFocusLinkSnapshot, setFocusLit, subscribeFocusLink } from '../focusLink'

beforeEach(() => clearFocusLit())

describe('Focus link store', () => {
  it('links a row to its arc and clears on leave', () => {
    setFocusLit('work-1', 'row')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'work-1', source: 'row' })
    clearFocusLit('work-1', 'row')
    expect(getFocusLinkSnapshot().lit).toBeNull()
  })

  it('links an arc to its row and supports keyboard focus', () => {
    setFocusLit('work-2', 'dial')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'work-2', source: 'dial' })
    clearFocusLit('work-2', 'dial')
    expect(getFocusLinkSnapshot().lit).toBeNull()
  })

  it('does not clear a newer selection or a different source', () => {
    setFocusLit('work-1', 'row')
    setFocusLit('work-2', 'dial')
    clearFocusLit('work-1', 'row')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'work-2', source: 'dial' })
    clearFocusLit('work-2', 'row')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'work-2', source: 'dial' })
  })

  it('keeps the same id for a block whose drawn arc stops at midnight', () => {
    const span = crossDaySpan(23 * 60, 60)
    expect(span).toMatchObject({ drawEnd: 1440, continuesAfter: true, endLabelMin: 60 })
    const listener = vi.fn()
    const unsubscribe = subscribeFocusLink(listener)
    setFocusLit('overnight-offscreen', 'dial')
    expect(getFocusLinkSnapshot().lit).toEqual({ id: 'overnight-offscreen', source: 'dial' })
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    setFocusLit('another-row', 'row')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
