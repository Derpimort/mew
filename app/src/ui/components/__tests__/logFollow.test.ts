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
   previewChanged() with whether the view still follows. */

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
  /* a browser keeps scrollTop between 0 and scrollHeight - clientHeight */
  let top = 0
  const view = {
    scrollHeight: 0,
    get scrollTop() {
      return top
    },
    set scrollTop(value: number) {
      top = Math.max(0, Math.min(value, view.scrollHeight - VIEW_HEIGHT))
    },
  }
  let pinned = true
  const follow = createLogFollow(() => view, {
    chat: () => useMew.getState().chat,
    thinking: () => useMew.getState().thinking,
  })
  /* SessionLog: the ResizeObserver, while pinned to the end */
  const grow = () => {
    view.scrollHeight = useMew.getState().chat.length * ROW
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
  for (let i = 0; i < 10; i += 1) post(i % 2 ? 'mew' : 'user', `row ${i}`)
  const chipMsg = useMew.getState().chat.at(-1)!
  const chipKey = optionKey(chipMsg.id, 'c1')
  const chipTop = 9 * ROW + 20
  return {
    view,
    post,
    chipKey,
    stop,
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
