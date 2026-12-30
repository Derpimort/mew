import { getShownPreview } from '../focus/optionPreview'
import { useMew } from '../../state/store'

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
   theirs, and a turn runs. Neither is a line MEW posts by itself. */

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
  /** the log's newest change is part of the owner's answer: their turn's */
  answer: () => boolean
}

/** What SessionLog's follow reads from the store. */
export function followStore(): LogFollowReads {
  return {
    chat: () => useMew.getState().chat,
    answer: () => useMew.getState().thinking,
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
  const toEnd = () => {
    const el = view()
    if (el) el.scrollTop = el.scrollHeight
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
    scrolled() {
      const el = view()
      return !el || el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD
    },
  }
}
