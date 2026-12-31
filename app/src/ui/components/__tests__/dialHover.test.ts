/* Task 248: the dial's hover look (.nx-stage[data-dial-hover]) ends once the pointer is off the
   dial, also when the node it was over went away under it. A card that closes under the pointer
   is that node: React's leave comes from the node the pointer leaves, so a move off the dial in
   one step brought no leave, and the look (the callouts and the focus chip shown) stayed until
   the pointer next crossed the dial. Node's own EventTarget stands in for the document, and each
   move names the element the pointer is over.
   A browser case was tried: it closed the card under a resting pointer with the page held busy,
   then moved the pointer off the dial in one step. In both of its runs (e2e 52873949208 without
   the fix, 52872195596 with it), it stopped at its precondition: Chromium looked under the resting
   pointer again by itself before it read the move, so the race could not be made. These rows,
   red first on their claims, are the proof. */

import { describe, expect, it, vi } from 'vitest'
import { dialHoverOff, dialHoverOn, dialStage } from '../dialHover'

const ARC = { on: 'an arc of the dial' }
const PAGE = { on: 'the page beside the dial' }

function dial() {
  const stage = {
    dataset: {} as DOMStringMap,
    contains: (node: unknown) => node === ARC,
  } as unknown as HTMLElement
  const doc = new EventTarget()
  /** the pointer moves, over `over` */
  const move = (over: unknown) => {
    const event = new Event('mousemove')
    Object.defineProperty(event, 'target', { value: over })
    doc.dispatchEvent(event)
  }
  const add = vi.spyOn(doc, 'addEventListener')
  const remove = vi.spyOn(doc, 'removeEventListener')
  /** the document's listeners still in place */
  const watching = () => add.mock.calls.length - remove.mock.calls.length
  return { stage, doc, move, watching }
}

describe("task 248: the dial's hover look ends once the pointer is off the dial", () => {
  it('a card closes under the pointer and the pointer leaves the dial in one move: the look goes at that move', () => {
    const { stage, doc, move } = dial()
    dialHoverOn(stage, doc)
    expect(
      stage.dataset.dialHover,
      '(precondition) the pointer is on the dial: the look is on'
    ).toBe('true')
    /* the card goes from under the pointer: no leave comes, its node is gone */
    move(PAGE)
    expect(stage.dataset.dialHover, "the pointer's move off the dial ends the look").toBe('false')
  })

  it('(guard) a move on the dial keeps the look', () => {
    const { stage, doc, move } = dial()
    dialHoverOn(stage, doc)
    move(ARC)
    expect(stage.dataset.dialHover).toBe('true')
  })

  it("(3) React's leave ends the look; one watch at a time, and none once the look is off, also when a move off the dial ended it", () => {
    const { stage, doc, move, watching } = dial()
    dialHoverOn(stage, doc)
    dialHoverOn(stage, doc)
    expect(watching(), 'an enter after an enter: one watch').toBe(1)
    dialHoverOff(stage)
    expect(stage.dataset.dialHover).toBe('false')
    expect(watching(), 'the leave ends the watch').toBe(0)
    dialHoverOn(stage, doc)
    move(PAGE)
    expect(watching(), 'the move off the dial ends the watch').toBe(0)
    move(PAGE)
    expect(stage.dataset.dialHover, 'the move off the dial ended the look').toBe('false')
  })

  /* review Y1: React sends no leave for a node it removes. The stage's ref is a module function,
     so React calls it once per stage, and the cleanup it returns runs when the stage unmounts
     (React 19), for example when the view changes by a key with the pointer still on the dial */
  it('(4) the stage unmounts while the look is on: its ref ends the watch with it', () => {
    const { stage, doc, watching } = dial()
    const unmount = dialStage(stage)
    dialHoverOn(stage, doc)
    expect(watching(), '(precondition) the look is on, and watched').toBe(1)
    unmount?.()
    expect(watching(), 'no document listener is left once the stage is gone').toBe(0)
  })
})
