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

const geometry = vi.hoisted(() => ({ noted: 0, offWindow: 0, candidates: [] as unknown[] }))
vi.mock('../dragGeometry', async (importOriginal) => {
  const real = await importOriginal<typeof import('../dragGeometry')>()
  return {
    ...real,
    dropNoted: (...args: Parameters<typeof real.dropNoted>) => {
      geometry.noted++
      geometry.candidates = args[0]
      return real.dropNoted(...args)
    },
    dropOffWindow: (...args: Parameters<typeof real.dropOffWindow>) => {
      geometry.offWindow++
      return real.dropOffWindow(...args)
    },
  }
})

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
const NEXT_DAY = '2026-09-17'
const NEXT_BLOCK: Block = { ...BLOCK, id: 'b2', title: 'Target day plan', dayKey: NEXT_DAY }

/* the window's listeners and the animation frames, by hand. Capture listeners
   run first, as a browser's do, and stopImmediatePropagation ends the round
   (the layers' Escape handler listens in the capture phase) */
type Listener = (e: unknown) => void
let listeners: Map<string, Set<Listener>>
let captures: Map<string, Set<Listener>>
let frames: Map<number, () => void>
let nextFrame = 0
const fire = (type: string, e: object = {}) => {
  let stopped = false
  const event = {
    preventDefault() {},
    stopPropagation: () => void (stopped = true),
    stopImmediatePropagation: () => void (stopped = true),
    ...e,
  }
  for (const fn of [...(captures.get(type) ?? []), ...(listeners.get(type) ?? [])]) {
    if (stopped) return
    fn(event)
  }
}
const onceOf = new WeakMap<Listener, Listener>()
const capturing = (opts: unknown) =>
  opts === true || (typeof opts === 'object' && !!(opts as { capture?: boolean })?.capture)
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
  const drag = h.render(() => useGridDrag(H, () => {}, new Map([[DAY, [BLOCK]]])))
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
  captures = new Map()
  frames = new Map()
  vi.stubGlobal('window', {
    addEventListener: (type: string, fn: Listener, opts?: unknown) => {
      const on = capturing(opts) ? captures : listeners
      if (!on.has(type)) on.set(type, new Set())
      const once = typeof opts === 'object' && !!(opts as { once?: boolean })?.once
      const run: Listener = once
        ? (e) => {
            on.get(type)?.delete(run)
            fn(e)
          }
        : fn
      if (once) onceOf.set(fn, run)
      on.get(type)!.add(run)
    },
    removeEventListener: (type: string, fn: Listener, opts?: unknown) =>
      (capturing(opts) ? captures : listeners).get(type)?.delete(onceOf.get(fn) ?? fn),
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

  it('a frame over the same snapped target recomputes nothing', () => {
    const drag = mount(1440)
    press(drag)
    move(10 * 60)
    runFrame()
    const noted = geometry.noted
    const offWindow = geometry.offWindow
    expect(noted).toBeGreaterThan(0)
    expect(offWindow).toBeGreaterThan(0)
    move(10 * 60 + 1)
    runFrame()
    expect(geometry.noted).toBe(noted)
    expect(geometry.offWindow).toBe(offWindow)
  })

  it("a target checks only its own day from Week's index", () => {
    const drag = h.render(() =>
      useGridDrag(
        1440,
        () => {},
        new Map([
          [DAY, [BLOCK]],
          [NEXT_DAY, [NEXT_BLOCK]],
        ])
      )
    )
    drag.gridRef.current = {
      getBoundingClientRect: () => ({ top: 0, left: 0 }),
      querySelectorAll: () => [
        { dataset: { daykey: DAY }, getBoundingClientRect: () => ({ left: 0, right: 100 }) },
        {
          dataset: { daykey: NEXT_DAY },
          getBoundingClientRect: () => ({ left: 100, right: 200 }),
        },
      ],
    } as unknown as HTMLDivElement
    press(drag)
    fire('mousemove', { clientX: 150, clientY: 10 * 60 })
    runFrame()
    expect(geometry.candidates).toEqual([NEXT_BLOCK])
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
    h.render(() => useGridDrag(1500, () => {}, new Map([[DAY, [BLOCK]]])))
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

/* task 89 (the walk's F5): a real drag swallows the click that trails it, and only that one. A
   drop that carries the block to another column remounts its tile, so the trailing click lands
   on the grid, never on the block whose onClick takes the swallow back. */
describe('task 89: a drag swallows the one click that trails it, never a later one', () => {
  it('the click right after the drop is the one swallowed', () => {
    const drag = mount(1440)
    press(drag)
    move(10 * 60)
    runFrame()
    fire('mouseup')
    expect(drag.consumeSuppressedClick()).toBe(true)
    expect(drag.consumeSuppressedClick()).toBe(false)
  })

  it('when no block takes the trailing click, the next click on a block opens it', async () => {
    const drag = mount(1440)
    press(drag)
    move(10 * 60)
    runFrame()
    fire('mouseup')
    expect(store.dragMove).toHaveBeenCalledExactlyOnceWith(BLOCK.id, DAY, 10 * 60)
    /* the trailing click went to the grid; the input's turn ends */
    await new Promise((resolve) => setTimeout(resolve, 0))
    runFrame()
    expect(drag.consumeSuppressedClick()).toBe(false)
  })

  it('a press that never crosses the threshold swallows nothing', () => {
    const drag = mount(1440)
    press(drag)
    fire('mouseup')
    expect(drag.consumeSuppressedClick()).toBe(false)
  })
})

describe('a resize keeps where on the grip the press began', () => {
  it('a threshold move from the outer part does not leap; an hour carried from there adds an hour', () => {
    const drag = mount(1440)
    const pressBottom = (offset: number) =>
      drag.beginResize(BLOCK, 'bottom', {
        button: 0,
        clientX: 50,
        clientY: BLOCK.endMin + offset,
        preventDefault() {},
        stopPropagation() {},
        currentTarget: { closest: () => ({ focus() {} }) },
      } as unknown as React.MouseEvent)

    pressBottom(15)
    move(BLOCK.endMin + 19)
    runFrame()
    fire('mouseup')
    expect(
      store.dragMove,
      'the threshold move adds only the snap step, never the old outer-grip leap'
    ).toHaveBeenCalledExactlyOnceWith(BLOCK.id, DAY, BLOCK.startMin, 65)

    pressBottom(15)
    move(BLOCK.endMin + 15 + 60)
    runFrame()
    fire('mouseup')
    expect(store.dragMove).toHaveBeenNthCalledWith(2, BLOCK.id, DAY, BLOCK.startMin, 120)
  })
})

/* Task 89: the tile is drawn 1.5 px below its start line. At a 560 px day that is
   about 4 minutes, and the 5-minute snap rounded a grab measured from the tile's box
   into a 5-minute shift: a block carried straight across landed 5 minutes late */
describe('task 89: a level carry lands where the pointer put it', () => {
  it('at a 560 px day, a press on the tile and a level move land the block where it was', () => {
    const H = 560
    const drag = h.render(() => useGridDrag(H, () => {}, new Map([[DAY, [BLOCK]]])))
    drag.gridRef.current = grid as unknown as HTMLDivElement
    const line = (BLOCK.startMin / (24 * 60)) * H
    drag.beginPress(BLOCK, {
      button: 0,
      clientX: 50,
      clientY: line + 8,
      preventDefault() {},
      currentTarget: { focus() {}, getBoundingClientRect: () => ({ top: line + 1.5 }) },
    } as unknown as React.MouseEvent)
    fire('mousemove', { clientX: 60, clientY: line + 8 })
    runFrame()
    fire('mouseup')
    expect(store.dragMove, 'a level carry within its day moves nothing').not.toHaveBeenCalled()
  })
})

/* Review B1 (task 91): the Week dock is a layer whose scope is the whole week,
   and a press focuses the pressed block, so Escape mid-drag reached the dock
   first (the layers' handler runs in the capture phase and ends the round):
   the dock closed, the drag stayed armed, and the release moved the block. The
   live gesture is the top layer: from the press to the release, Escape is its
   own, and the release's click acts on nothing. */
describe('task 91: a live drag is the top layer for Escape', () => {
  it('with the dock open over the week, Escape mid-drag cancels the drag and only the drag; the release moves nothing and its click reaches nothing; the next Escape closes the dock', async () => {
    vi.resetModules()
    const { openLayer } = await import('../../layers')
    const fresh = (await import('../useGridDrag')).useGridDrag
    /* the pressed block has focus, and the dock's scope holds it */
    const block = { isConnected: true }
    vi.stubGlobal('document', { activeElement: block, body: {}, addEventListener() {} })
    const dockClosed = vi.fn()
    const letGo = openLayer(() => ({
      root: () => null,
      close: dockClosed,
      scope: () => [block as unknown as Element],
    }))
    const page = vi.fn()
    window.addEventListener('click', page)

    const drag = h.render(() => fresh(1440, () => {}, new Map([[DAY, [BLOCK]]])))
    drag.gridRef.current = grid as unknown as HTMLDivElement
    press(drag)
    move(10 * 60)
    runFrame()
    fire('keydown', { key: 'Escape' })
    expect(dockClosed, 'the Escape cancelled the drag, not the dock').not.toHaveBeenCalled()
    move(11 * 60)
    fire('mouseup')
    fire('click')
    expect(store.dragMove, 'the release moved nothing').not.toHaveBeenCalled()
    expect(page, "the release's click reached nothing").not.toHaveBeenCalled()

    await new Promise((r) => setTimeout(r, 0))
    fire('keydown', { key: 'Escape' })
    expect(dockClosed, 'the next Escape closes the dock').toHaveBeenCalledOnce()
    fire('click')
    expect(page, 'a later click acts as ever').toHaveBeenCalledOnce()
    letGo()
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
