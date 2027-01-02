/* Where the day list sits. It follows now until the owner scrolls it, by any
   means (wheel, touch, keys, the scrollbar); after that it stays where they put
   it. A dial item that scrolls its row into view hands the list back when it
   lets go: to now while following, else to the owner's own position. */

export interface ListFollow {
  followNow: boolean
  /** where the list was before a dial item scrolled it; null when none did */
  returnTo: number | null
}

export const FOLLOWING_NOW: ListFollow = { followNow: true, returnTo: null }

/** The owner moved the list: it stays there, and no dial scroll is pending. */
export const OWNER_PLACED: ListFollow = { followNow: false, returnTo: null }

/** A scroll the list asked for: where to, and how long a smooth one may travel. */
export interface PendingScroll {
  top: number
  until: number
}

/** Whether a scroll event is the list's own: it arrived where the list asked,
    or a smooth scroll is still on its way there. Anything else is the owner. */
export function isOwnScroll(pending: PendingScroll | null, scrollTop: number, now: number) {
  if (!pending) return false
  return Math.abs(scrollTop - pending.top) < 1 || now <= pending.until
}

/** A dial item lit its row: scroll it into view, remembering where the list was. */
export function onDialLit(
  state: ListFollow,
  scrollTop: number,
  want: number
): { state: ListFollow; scrollTo: number | null } {
  if (Math.abs(want - scrollTop) < 1) return { state, scrollTo: null }
  return { state: { ...state, returnTo: state.returnTo ?? scrollTop }, scrollTo: want }
}

/** The dial let go: to a row the owner points at or focuses (`unlit` false), or
    to nothing (`unlit` true). A dial scroll is handed back; with nothing lit, a
    list that follows now returns to now. */
export function onDialReleased(
  state: ListFollow,
  scrollTop: number,
  anchorTop: number | null,
  unlit: boolean
): { state: ListFollow; scrollTo: number | null } {
  const home = unlit && state.followNow ? (anchorTop ?? state.returnTo) : state.returnTo
  return {
    state: { ...state, returnTo: null },
    scrollTo: home !== null && Math.abs(home - scrollTop) >= 1 ? home : null,
  }
}
