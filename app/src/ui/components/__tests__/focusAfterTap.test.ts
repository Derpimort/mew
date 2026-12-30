/* Task 79 round 2 (R4): focus after a tap whose button goes away. Headless
   (no jsdom): the document, its focus and the frames are stubbed. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusAfterTap } from '../focusAfterTap'

function page() {
  const body = { isConnected: true }
  const input = { isConnected: true, focus: vi.fn() }
  const button = { isConnected: true }
  const doc = {
    body,
    activeElement: button as unknown,
    querySelector: vi.fn((sel: string) => (sel === '.prompt-card textarea' ? input : null)),
  }
  const frames: (() => void)[] = []
  vi.stubGlobal('document', doc)
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => frames.push(cb))
  const frame = () => frames.shift()?.()
  return { doc, body, input, button, frame, frames }
}

afterEach(() => vi.unstubAllGlobals())

describe('focusAfterTap', () => {
  it('an answered card drops its taps: focus goes to the chat input, not the page', () => {
    const p = page()
    focusAfterTap(p.button as never)
    p.doc.activeElement = p.body // the tapped button is gone
    p.frame()
    expect(p.input.focus).toHaveBeenCalledTimes(1)
    expect(p.frames).toHaveLength(0)
  })

  it('a tap whose button stays keeps its focus; a later loss still reaches the input', () => {
    const p = page()
    focusAfterTap(p.button as never)
    p.frame() // still on the button: "try again now" while the copy is out of reach
    p.frame()
    expect(p.input.focus).not.toHaveBeenCalled()
    p.button.isConnected = false // the week opens a moment later
    p.frame()
    expect(p.input.focus).toHaveBeenCalledTimes(1)
  })

  it('focus the tap moved on purpose stays where it went', () => {
    const p = page()
    focusAfterTap(p.button as never)
    p.doc.activeElement = { isConnected: true } // a chip MEW offers next
    p.frame()
    expect(p.input.focus).not.toHaveBeenCalled()
    expect(p.frames).toHaveLength(0)
  })

  it('stops watching after its frames', () => {
    const p = page()
    focusAfterTap(p.button as never, 2)
    for (let i = 0; i < 5; i++) p.frame()
    expect(p.frames).toHaveLength(0)
    expect(p.input.focus).not.toHaveBeenCalled()
  })
})
