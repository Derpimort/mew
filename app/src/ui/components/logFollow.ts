/* The chat log's follow (SessionLog). While the view is pinned to its end,
   the log growing takes the view to its new end: new rows, streamed tokens,
   the thinking row. This is the follow SessionLog ran inline, as it was;
   task 220 makes it hold under an option's preview. */

export interface LogView {
  scrollTop: number
  readonly scrollHeight: number
}

export interface LogFollowReads {
  /** the store's chat, newest last */
  chat: () => readonly { id: string; role: string }[]
  /** a turn is running */
  thinking: () => boolean
}

export interface LogFollow {
  /** The log grew while the view is pinned to its end. */
  grew(): void
  /** The shown preview changed; `pinned` says whether the view still follows the log. */
  previewChanged(pinned: boolean): void
}

export function createLogFollow(view: () => LogView | null, _reads: LogFollowReads): LogFollow {
  const toEnd = () => {
    const el = view()
    if (el) el.scrollTop = el.scrollHeight
  }
  return {
    grew() {
      toEnd()
    },
    previewChanged() {},
  }
}
