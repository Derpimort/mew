/* VIEW 4: one way to open a block's card from outside the dial. The dial
   listens while it is on screen; with nobody listening the Focus view opens
   its own card. */

import { describe, expect, it } from 'vitest'
import { onFocusOpen, requestFocusOpen } from '../focusOpen'

describe('focusOpen', () => {
  it('a request is taken only while the dial listens, and leaving stops it', () => {
    expect(requestFocusOpen('b1')).toBe(false)

    const heard: string[] = []
    const stop = onFocusOpen((id) => heard.push(id))
    expect(requestFocusOpen('b1')).toBe(true)
    expect(heard).toEqual(['b1'])

    stop()
    expect(requestFocusOpen('b2')).toBe(false)
    expect(heard).toEqual(['b1'])
  })
})
