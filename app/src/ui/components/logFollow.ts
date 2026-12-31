import { getShownPreview } from '../focus/optionPreview'
import { turnInFlightNow, useMew } from '../../state/store'

/* The chat log's follow (SessionLog). While the view is pinned to its end,
   the log growing takes the view to its new end: new rows, streamed tokens,
   the thinking row.

   Task 220: a preview stays while the pointer rests. While an option's
   preview is shown (a chip, a nudge action or a plan card under the pointer
   or keyboard focus), a line MEW posts by itself (a tick's nudge, the learn
   offer) grows the log below the option and the view stays where it is. The
   option stays under the pointer and its picture stays: following the log
   would slide the option out from under a still pointer, and that takes the
   picture as a real leave does. When the preview goes (the pointer or focus
   leaves, or the option is spent), the view goes to the log's end, and the
   new line shows then. The line itself is never dropped or delayed: it is in
   the store and the log at once, and only the scroll waits.

   What the owner does still follows at once: a line they send lands as
   theirs, and their turn's rows are their answer, whenever the preview
   began. Neither is a line MEW posts by itself. The store adds a streamed
   reply's first row in the same update that clears `thinking`, so the
   answer is read from the turn's own flag, at each change to the chat (see
   followStore). What the store posts once that flag is down (the reply's
   other option, the nudges the turn held back) waits as a line MEW posts by
   itself does; the turn's offers take the view by a jump of their own.

   Task 231: a scroll event comes a frame after its scroll, and in that frame
   before the ResizeObserver. So the follow's own scroll to the end is read
   after rows that landed since have grown the log, past the band that counts
   as the end, and reading it as the owner's would let the end go. A scroll
   event that leaves the view where the follow put it (within the band, so a
   browser clamping the view on a shorter log counts too) keeps the log
   pinned; the observer's call in the same frame takes the new end. The
   owner's own scroll up leaves that place and lets the end go, as before. */

/** How close to the bottom (px) still counts as "stuck to the bottom": within
    this band new output auto-scrolls; scroll up past it and MEW stops yanking. */
export const STICK_THRESHOLD = 80

export interface LogView {
  scrollTop: number
  readonly scrollHeight: number
  readonly clientHeight: number
}

export interface LogFollowReads {
  /** the store's chat, newest last */
  chat: () => readonly { id: string; role: string }[]
  /** the owner's answer is landing: their turn runs, or the log's newest change came while it ran */
  answer: () => boolean
}

/** whether the chat's newest change came while the owner's turn ran, kept by
    one store subscription (made by the first followStore call) */
let answerNewest = false
let watching = false

/** What SessionLog's follow reads from the store. */
export function followStore(): LogFollowReads {
  if (!watching) {
    watching = true
    useMew.subscribe((s, prev) => {
      if (s.chat !== prev.chat) answerNewest = turnInFlightNow()
    })
  }
  return {
    chat: () => useMew.getState().chat,
    answer: () => turnInFlightNow() || answerNewest,
  }
}

export interface LogFollow {
  /** The log grew while the view is pinned to its end. */
  grew(): void
  /** The shown preview changed; `pinned` says whether the view still follows the log. */
  previewChanged(pinned: boolean): void
  /** A scroll event on the view: whether it follows the log from here (`pinned`: it did). */
  scrolled(pinned: boolean): boolean
}

export function createLogFollow(view: () => LogView | null, reads: LogFollowReads): LogFollow {
  /** the newest line when the preview came: null with no line yet, undefined with no preview */
  let mark: string | null | undefined
  /** the log grew under a held preview, so its end is owed once the preview goes */
  let owed = false
  /** where the follow last put the view, until the scroll event that reads it */
  let put: number | null = null
  const toEnd = () => {
    const el = view()
    if (!el) return
    const before = el.scrollTop
    el.scrollTop = el.scrollHeight
    /* only a scroll that moved the view brings a scroll event to read the
       mark: one that moved nothing (the observer's call on a width-only
       change, the view already at its end) leaves none, or a later scroll
       of the owner's would read as the follow's own (review round 2, n1) */
    if (el.scrollTop !== before) put = el.scrollTop
  }
  const newest = () => {
    const chat = reads.chat()
    return chat.length ? chat[chat.length - 1].id : null
  }
  /** a line of the owner's has landed since the preview came (a mark the chat
      no longer holds counts as one: the log was replaced under it) */
  const ownerSpoke = () => {
    const chat = reads.chat()
    const from = mark == null ? -1 : chat.findIndex((line) => line.id === mark)
    if (mark != null && from < 0) return true
    return chat.slice(from + 1).some((line) => line.role === 'user')
  }
  return {
    grew() {
      if (getShownPreview() && !reads.answer() && !ownerSpoke()) {
        owed = true
        return
      }
      owed = false
      toEnd()
    },
    previewChanged(pinned) {
      if (getShownPreview()) {
        if (mark === undefined) mark = newest()
        return
      }
      mark = undefined
      if (!owed) return
      owed = false
      if (pinned) toEnd()
    },
    scrolled(pinned) {
      const el = view()
      const ours = put
      put = null
      if (!el) return true
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD) return true
      /* the follow's own scroll, read after rows landed: still where it put the view */
      return pinned && ours != null && el.scrollTop >= ours - STICK_THRESHOLD
    },
  }
}
