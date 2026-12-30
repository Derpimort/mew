import { describe, expect, it } from 'vitest'
import { FOLLOWING_NOW, isOwnScroll, onDialLit, onDialReleased, OWNER_PLACED } from '../listFollow'

describe('day list follow', () => {
  it('tells its own scrolls from the owner’s', () => {
    // an instant scroll the list asked for lands on its target
    expect(isOwnScroll({ top: 56, until: 100 }, 56, 500)).toBe(true)
    // a smooth one is still travelling there
    expect(isOwnScroll({ top: 112, until: 900 }, 40, 300)).toBe(true)
    // PageDown, arrow keys, a scrollbar drag or a plain scroll: nothing was asked
    expect(isOwnScroll(null, 130, 0)).toBe(false)
    // the owner scrolls somewhere else after the list's own scroll window
    expect(isOwnScroll({ top: 56, until: 100 }, 130, 500)).toBe(false)
  })

  it('after the owner scrolls, letting go of a row never returns to now', () => {
    const state = OWNER_PLACED
    // pointer across rows: lit goes row to row, then to nothing
    expect(onDialReleased(state, 130, 0, false).scrollTo).toBeNull()
    expect(onDialReleased(state, 130, 0, true).scrollTo).toBeNull()
  })

  it('an arc hover scrolls its row into view and hands back the owner’s position', () => {
    const lit = onDialLit(OWNER_PLACED, 130, 0)
    expect(lit.scrollTo).toBe(0)
    expect(lit.state.returnTo).toBe(130)
    // a second arc keeps the first position to return to
    const again = onDialLit(lit.state, 0, 56)
    expect(again.state.returnTo).toBe(130)
    const released = onDialReleased(again.state, 56, 0, true)
    expect(released.scrollTo).toBe(130)
    expect(released.state).toEqual(OWNER_PLACED)
  })

  it('an arc whose row already shows moves nothing and has nothing to return', () => {
    const lit = onDialLit(OWNER_PLACED, 130, 130)
    expect(lit.scrollTo).toBeNull()
    expect(lit.state.returnTo).toBeNull()
    expect(onDialReleased(lit.state, 130, 0, true).scrollTo).toBeNull()
  })

  it('while following now, letting go returns to now', () => {
    const lit = onDialLit(FOLLOWING_NOW, 56, 186)
    expect(lit.scrollTo).toBe(186)
    // the minute moved on while the arc was lit: now is one row further
    expect(onDialReleased(lit.state, 186, 112, true).scrollTo).toBe(112)
  })

  it('a dial scroll is handed back when keyboard focus on a row takes over', () => {
    const lit = onDialLit(FOLLOWING_NOW, 56, 186)
    const toRow = onDialReleased(lit.state, 186, 56, false)
    expect(toRow.scrollTo).toBe(56)
    // a row lit with no dial scroll behind it never moves the list
    expect(onDialReleased(FOLLOWING_NOW, 120, 56, false).scrollTo).toBeNull()
  })
})
