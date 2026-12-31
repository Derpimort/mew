/* Task 220: a preview stays while the pointer rests. VIEW 5's proof read a
   chip's picture while the learn offer posted mid-hover: the log followed the
   new line, the chip slid out from under the still pointer and its picture
   went, as a real leave takes it. While an option's preview is shown, a line
   MEW posts by itself grows the log below the option and the view stays; the
   view takes the log's end once the preview goes.

   These suites run with no DOM, so the log here is the numbers SessionLog's
   follow reads and writes: the scroller's scrollTop and scrollHeight, with
   each row a fixed height. The rows are the store's own chat, posted the way
   MEW posts a line (window.__mewSay), and the picture is the real option
   preview store. The follow is wired as SessionLog wires it: the log's
   growth while pinned calls grew(), and each preview change calls
   previewChanged() with whether the view still follows.

   Task 231 (folded into task 220): the frame. A browser sends a scroll event
   one frame after the scroll, and in that frame it sends the scroll event
   first and the ResizeObserver's after it. So rows that land between the
   follow's scroll to the end and the next frame have grown the log by the time
   SessionLog reads the follow's own scroll event. `land` puts a line in the
   store and the log without the observer's call, and `frame` runs the next
   frame in that order. */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useMew } from '../../../state/store'
import type { ChatMessage } from '../../../domain/types'
import { addGhost, previewOf } from '../../../domain/preview'
import {
  clearOptionPreview,
  getShownPreview,
  optionKey,
  showOptionPreview,
  subscribeOptionPreview,
} from '../../focus/optionPreview'
import { createLogFollow } from '../logFollow'

const DAY = '2026-09-16'
const ROW = 60
const VIEW_HEIGHT = 400
const preview = previewOf(DAY, [
  addGhost('Lunch', 'private', { dayKey: DAY, startMin: 12 * 60, endMin: 13 * 60 }),
])

let n = 0
const line = (role: ChatMessage['role'], body: string): ChatMessage => ({
  id: `line-${++n}`,
  role,
  body,
  ts: n,
})

/** A pinned log of ten rows; the chip sits in the newest. */
function pinnedLog() {
  /* a browser keeps scrollTop between 0 and scrollHeight - clientHeight, and
     owes a scroll event once it moves */
  let top = 0
  let moved = false
  const view = {
    scrollHeight: 0,
    clientHeight: VIEW_HEIGHT,
    get scrollTop() {
      return top
    },
    set scrollTop(value: number) {
      const next = Math.max(0, Math.min(value, view.scrollHeight - VIEW_HEIGHT))
      if (next !== top) moved = true
      top = next
    },
  }
  /* each row's height in rows: a line is one, a six-line reply six */
  const tall = new Map<string, number>()
  const logHeight = () =>
    useMew.getState().chat.reduce((sum, row) => sum + (tall.get(row.id) ?? 1) * ROW, 0)
  /* a shorter log takes the view with it, as a browser clamps scrollTop */
  const layout = () => {
    view.scrollHeight = logHeight()
    view.scrollTop = top
  }
  let pinned = true
  /** the log's height when the ResizeObserver last called */
  let observed = 0
  const follow = createLogFollow(() => view, {
    chat: () => useMew.getState().chat,
    answer: () => useMew.getState().thinking,
  })
  /* SessionLog: the ResizeObserver, while pinned to the end */
  const grow = () => {
    layout()
    observed = view.scrollHeight
    if (pinned) follow.grew()
  }
  /* SessionLog: the preview store's subscription */
  const stop = subscribeOptionPreview(() => follow.previewChanged(pinned))
  /* window.__mewSay: a line lands in the store, and the log grows */
  const post = (role: ChatMessage['role'], body: string) => {
    const next = line(role, body)
    useMew.setState((s) => ({ chat: [...s.chat, next] }))
    grow()
    return next
  }
  /* a line lands in the store and the log, before the next frame */
  const land = (role: ChatMessage['role'], body: string, rows = 1) => {
    const next = line(role, body)
    tall.set(next.id, rows)
    useMew.setState((s) => ({ chat: [...s.chat, next] }))
    layout()
    return next
  }
  /* the next frame: SessionLog's onScroll on the scroll event owed, then the
     ResizeObserver if the log's height changed since it last called */
  const frame = () => {
    if (moved) {
      moved = false
      pinned = follow.scrolled(pinned)
    }
    if (view.scrollHeight !== observed) grow()
  }
  for (let i = 0; i < 10; i += 1) post(i % 2 ? 'mew' : 'user', `row ${i}`)
  const chipMsg = useMew.getState().chat.at(-1)!
  const chipKey = optionKey(chipMsg.id, 'c1')
  const chipTop = 9 * ROW + 20
  return {
    view,
    post,
    land,
    frame,
    chipKey,
    stop,
    pinned: () => pinned,
    /** the newest row goes from the store and the log */
    drop: () => {
      useMew.setState((s) => ({ chat: s.chat.slice(0, -1) }))
      layout()
    },
    /** the ResizeObserver calls with the log's height unchanged (a width-only
        change): the follow's scroll to the end does not move the view */
    resized: () => grow(),
    /** the owner scrolls the view by `by` px (up is negative) */
    ownerScrolls: (by: number) => {
      view.scrollTop = top + by
    },
    scrollUp: () => {
      pinned = false
      view.scrollTop -= 3 * ROW
    },
    /** the chip's box top in the view */
    chipBox: () => chipTop - view.scrollTop,
    atEnd: () => view.scrollTop === view.scrollHeight - VIEW_HEIGHT,
  }
}

let log: ReturnType<typeof pinnedLog>
beforeEach(() => {
  useMew.setState({ chat: [], thinking: false })
  log = pinnedLog()
})
afterEach(() => {
  log.stop()
  clearOptionPreview()
  useMew.setState({ chat: [], thinking: false })
})

describe('task 220: a preview stays while the pointer rests', () => {
  it('a line MEW posts by itself during a hover leaves the hovered chip where it is, and its picture published', () => {
    expect(log.atEnd(), 'pinned to the end before the hover').toBe(true)
    showOptionPreview(log.chipKey, preview, 'pointer')
    const box = log.chipBox()
    expect(box, 'the chip is in the view, above its end').toBeGreaterThan(0)
    expect(box, 'the chip is in the view, above its end').toBeLessThan(VIEW_HEIGHT)
    const offer = log.post('nudge', 'want me to just do that from now on?')
    expect(log.chipBox(), "the hovered chip's box").toBe(box)
    expect(getShownPreview()?.key, 'the preview stays published').toBe(log.chipKey)
    expect(
      useMew.getState().chat.at(-1)?.id,
      'the line is in the store at once: never dropped or delayed, only its scroll'
    ).toBe(offer.id)
    log.post('mew', 'a second line, still held')
    expect(log.chipBox(), 'two lines: the chip still holds').toBe(box)
  })

  it('when the pointer leaves, the view takes the log’s end and the new line shows', () => {
    showOptionPreview(log.chipKey, preview, 'pointer')
    log.post('nudge', 'want me to just do that from now on?')
    clearOptionPreview(log.chipKey, 'pointer')
    expect(getShownPreview()).toBeNull()
    expect(log.atEnd(), 'the view is at the new end').toBe(true)
  })

  it('keyboard focus holds as hover does, and blur lets the log follow', () => {
    showOptionPreview(log.chipKey, preview, 'focused')
    const box = log.chipBox()
    log.post('nudge', 'a tick’s nudge')
    expect(log.chipBox(), 'the focused chip stays').toBe(box)
    expect(getShownPreview()?.key).toBe(log.chipKey)
    clearOptionPreview(log.chipKey, 'focused')
    expect(log.atEnd(), 'blurred: the view is at the new end').toBe(true)
  })

  it('a line the owner sends follows at once, preview or not', () => {
    showOptionPreview(log.chipKey, preview, 'pointer')
    log.post('nudge', 'held while the pointer rests')
    log.post('user', 'move lunch to 1')
    expect(log.atEnd(), "the owner's line shows").toBe(true)
  })

  it('a running turn follows at once, preview or not', () => {
    showOptionPreview(log.chipKey, preview, 'pointer')
    useMew.setState({ thinking: true })
    log.post('mew', 'a reply streams in')
    expect(log.atEnd(), 'the turn shows').toBe(true)
  })

  it('with no preview shown the log follows as before', () => {
    log.post('nudge', 'a tick’s nudge')
    expect(log.atEnd()).toBe(true)
  })

  it('scrolled up after a held line, the preview going yanks nothing', () => {
    showOptionPreview(log.chipKey, preview, 'pointer')
    log.post('nudge', 'held')
    log.scrollUp()
    const top = log.view.scrollTop
    clearOptionPreview(log.chipKey, 'pointer')
    expect(log.view.scrollTop, 'the owner scrolled away: the view stays').toBe(top)
  })
})

describe('task 231: the log stays pinned to its end when rows land within a frame', () => {
  it('rows that land between the follow’s scroll to the end and the next frame keep the log pinned', () => {
    /* the observer calls at once: the follow takes the end, and its scroll event is owed */
    log.post('nudge', 'a line of MEW’s own')
    /* two more rows land before the next frame: 120 px, past the 80 px band */
    log.land('mew', 'a second line')
    log.land('mew', 'a third line')
    log.frame()
    expect(log.pinned(), 'the follow’s own scroll event, read late, lets nothing go').toBe(true)
    expect(log.atEnd(), 'the view is at the new end').toBe(true)
  })

  it('a turn’s rows, two to a frame (the owner’s line, a tool card, a six-line reply, the learn offer), keep the log at its end', () => {
    log.land('user', 'what is next today')
    log.frame()
    log.land('tool', 'listing your blocks')
    log.land('mew', 'a six-line reply', 6)
    log.frame()
    log.land('nudge', 'want me to just do that from now on?')
    log.frame()
    log.frame()
    expect(log.pinned(), 'pinned through the turn').toBe(true)
    expect(log.atEnd(), 'the learn offer shows at the end').toBe(true)
  })

  it('a row that goes clamps the view to the shorter end; rows that land after it in the same frame keep the log pinned', () => {
    log.drop()
    log.land('mew', 'a line')
    log.land('mew', 'another line')
    log.frame()
    expect(log.pinned(), 'the clamp is the browser’s, not the owner’s').toBe(true)
    expect(log.atEnd()).toBe(true)
  })

  it('the owner’s own scroll up lets the end go, rows landing or not, and back at the end it follows again', () => {
    log.ownerScrolls(-3 * ROW)
    const top = log.view.scrollTop
    log.land('nudge', 'a tick’s nudge')
    log.frame()
    expect(log.pinned(), 'the owner scrolled away').toBe(false)
    expect(log.view.scrollTop, 'nothing yanks the view').toBe(top)
    log.ownerScrolls(10 * ROW)
    log.frame()
    expect(log.pinned(), 'back at the end').toBe(true)
    log.land('mew', 'a new line')
    log.frame()
    expect(log.atEnd(), 'the log follows again').toBe(true)
  })
})

describe('task 220, review round 2 (n1): a scroll to the end that moved nothing leaves no mark', () => {
  it('after a width-only resize, the owner’s small scroll up under a held preview lets the end go', () => {
    log.frame() // the setup's last scroll event is read: nothing is owed
    /* the observer calls on a width-only change: the follow's scroll to the
       end moves nothing, so no scroll event comes to read it */
    log.resized()
    showOptionPreview(log.chipKey, preview, 'pointer')
    /* MEW posts under the held preview: the log grows, the view stays */
    log.post('nudge', 'a tick’s nudge')
    /* the owner scrolls up 40 px, inside the 80 px band of where the view was */
    log.ownerScrolls(-40)
    const top = log.view.scrollTop
    log.frame()
    expect(log.pinned(), 'the owner’s scroll up lets the end go').toBe(false)
    clearOptionPreview(log.chipKey, 'pointer')
    expect(log.view.scrollTop, 'the preview’s end yanks nothing').toBe(top)
  })
})
