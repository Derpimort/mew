/* PERF 13: the week grid's drag does its work once per animation frame, on the
   frame's last pointer position. These drive the hook itself through its
   window listeners, with the frame stubbed so each case says when a frame
   runs: a release, or a new grid height, between a move and its frame still
   lands where the pointer last was.

   No DOM here: React's three hooks the drag uses run on a small stand-in
   (state and refs in slots, an effect re-run when its deps change, its
   cleanup first), and the store hands the hook a spy for dragMove. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block } from '../../../domain/types'

const h = vi.hoisted(() => {
  type Effect = { fn: () => void | (() => void); deps?: unknown[]; cleanup?: () => void }
  let slots: unknown[] = []
  let effects: Effect[] = []
  let at = 0
  let effectAt = 0
  let due: number[] = []
  const changed = (a?: unknown[], b?: unknown[]) =>
    !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]))
  return {
    useState(init: unknown) {
      const k = at++
      if (!(k in slots)) slots[k] = typeof init === 'function' ? (init as () => unknown)() : init
      const set = (v: unknown) => {
        slots[k] = typeof v === 'function' ? (v as (p: unknown) => unknown)(slots[k]) : v
      }
      return [slots[k], set]
    },
    useRef(init: unknown) {
      const k = at++
      if (!(k in slots)) slots[k] = { current: init }
      return slots[k]
    },
    useEffect(fn: Effect['fn'], deps?: unknown[]) {
      const k = effectAt++
      const prev = effects[k]
      if (!prev || changed(prev.deps, deps)) {
        effects[k] = { fn, deps, cleanup: prev?.cleanup }
        due.push(k)
      }
    },
    /** one render of the hook, then its due effects, each after its own cleanup */
    render<T>(hook: () => T): T {
      at = 0
      effectAt = 0
      const out = hook()
      for (const k of due.splice(0)) {
        const effect = effects[k]
        effect.cleanup?.()
        effect.cleanup = effect.fn() || undefined
      }
      return out
    },
    unmount() {
      for (const effect of effects) effect?.cleanup?.()
      slots = []
      effects = []
      due = []
    },
  }
})

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: h.useState,
  useRef: h.useRef,
  useEffect: h.useEffect,
}))

const store = vi.hoisted(() => ({ dragMove: vi.fn(), blocks: [] as unknown[] }))
vi.mock('../../../state/store', () => ({
  useMew: <T>(select: (s: typeof store) => T) => select(store),
  dragRulebook: () => [],
}))

const { useGridDrag } = await import('../useGridDrag')

const DAY = '2026-09-16'
const BLOCK: Block = {
  id: 'b1',
  title: 'Deck review',
  tag: 'work',
  dayKey: DAY,
  startMin: 9 * 60,
  endMin: 10 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

/* the window's listeners and the animation frames, by hand */
let listeners: Map<string, Set<(e: unknown) => void>>
let frames: Map<number, () => void>
let nextFrame = 0
const fire = (type: string, e: object = {}) =>
  [...(listeners.get(type) ?? [])].forEach((fn) => fn({ preventDefault() {}, ...e }))
const runFrame = () => {
  const due = [...frames.values()]
  frames.clear()
  due.forEach((fn) => fn())
}

/* a grid one column wide whose height in px is the day in minutes (H = 1440),
   so a pointer's y reads as the minute the block's top lands on */
const grid = {
  getBoundingClientRect: () => ({ top: 0, left: 0 }),
  querySelectorAll: () => [
    { dataset: { daykey: DAY }, getBoundingClientRect: () => ({ left: 0, right: 100 }) },
  ],
}
function mount(H: number) {
  const drag = h.render(() => useGridDrag(H, () => {}))
  drag.gridRef.current = grid as unknown as HTMLDivElement
  return drag
}
/** press the block at its top edge, so the block's top follows the pointer */
function press(drag: ReturnType<typeof useGridDrag>) {
  drag.beginPress(BLOCK, {
    button: 0,
    clientX: 50,
    clientY: BLOCK.startMin,
    preventDefault() {},
    currentTarget: { focus() {}, getBoundingClientRect: () => ({ top: BLOCK.startMin }) },
  } as unknown as React.MouseEvent)
}
const move = (y: number) => fire('mousemove', { clientX: 50, clientY: y })

beforeEach(() => {
  listeners = new Map()
  frames = new Map()
  vi.stubGlobal('window', {
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    },
    removeEventListener: (type: string, fn: (e: unknown) => void) =>
      listeners.get(type)?.delete(fn),
  })
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => {
    frames.set(++nextFrame, fn)
    return nextFrame
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  store.dragMove.mockReset()
})
afterEach(() => {
  h.unmount()
  vi.unstubAllGlobals()
})

describe('PERF 13: the grid drag works once a frame, on the last pointer position', () => {
  it('two moves before a frame land as the second; the drop is there', () => {
    const drag = mount(1440)
    press(drag)
    move(10 * 60)
    move(11 * 60)
    expect(frames.size).toBe(1)
    runFrame()
    fire('mouseup')
    expect(store.dragMove).toHaveBeenCalledExactlyOnceWith(BLOCK.id, DAY, 11 * 60)
  })

  it('a release with no frame since the last move drops at that move', () => {
    const drag = mount(1440)
    press(drag)
    move(10 * 60)
    runFrame()
    move(11 * 60) // its frame is still waiting at the release
    fire('mouseup')
    expect(store.dragMove).toHaveBeenCalledExactlyOnceWith(BLOCK.id, DAY, 11 * 60)
    expect(frames.size).toBe(0)
  })

  it('a new grid height between a move and its frame keeps the move: the drop is where the pointer last was', () => {
    const drag = mount(1440)
    press(drag)
    move(10 * 60)
    runFrame()
    move(11 * 60) // its frame is still waiting when the grid's height changes
    h.render(() => useGridDrag(1500, () => {}))
    expect(frames.size).toBe(0)
    fire('mouseup')
    expect(store.dragMove).toHaveBeenCalledExactlyOnceWith(BLOCK.id, DAY, 11 * 60)
  })

  it('Escape drops the waiting frame and the drag with it', () => {
    const drag = mount(1440)
    press(drag)
    move(10 * 60)
    fire('keydown', { key: 'Escape' })
    expect(frames.size).toBe(0)
    fire('mouseup')
    expect(store.dragMove).not.toHaveBeenCalled()
  })
})

/** press the block's bottom edge, so its end follows the pointer */
function pressEdge(drag: ReturnType<typeof useGridDrag>) {
  drag.beginResize(BLOCK, 'bottom', {
    button: 0,
    clientX: 50,
    clientY: BLOCK.endMin,
    stopPropagation() {},
    preventDefault() {},
    currentTarget: { closest: () => ({ focus() {} }) },
  } as unknown as React.MouseEvent)
}
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('task 162: the click a drag leaves behind is swallowed, and only that one', () => {
  it("a resize released past the block's edge: the owner's next click opens its card", async () => {
    const drag = mount(1440)
    pressEdge(drag)
    move(11 * 60) // the bottom edge follows the pointer past the block
    runFrame()
    fire('mouseup') // released off the block, so no click lands on it
    expect(store.dragMove).toHaveBeenCalledOnce()
    await nextTask() // the owner's own click comes in a later task
    expect(drag.consumeSuppressedClick()).toBe(false)
  })

  it('the click that trails the release on the block is still swallowed, once', () => {
    const drag = mount(1440)
    pressEdge(drag)
    move(11 * 60)
    runFrame()
    fire('mouseup')
    /* the browser fires it in the release's own task */
    expect(drag.consumeSuppressedClick()).toBe(true)
    expect(drag.consumeSuppressedClick()).toBe(false)
  })
})
