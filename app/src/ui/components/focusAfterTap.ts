/* Task 79 round 2 (R4): a tap whose button goes away with it (a nudge card
   is answered and drops its taps; "try again now" opens the week) hands
   focus to the chat input, so focus never falls to the page itself. A tap
   whose button stays keeps its focus, and focus the tap moved on purpose
   stays where it went. */

/** Watch the next frames after a tap on `from`: once focus is lost (on the
    page itself, or on a button no longer there), the chat input takes it. */
export function focusAfterTap(from: Element | null, frames = 60): void {
  if (typeof document === 'undefined' || typeof requestAnimationFrame === 'undefined') return
  requestAnimationFrame(() => {
    const active = document.activeElement
    const lost = !active || active === document.body || !active.isConnected
    if (lost) {
      const input = document.querySelector<HTMLTextAreaElement>('.prompt-card textarea')
      if (input) {
        input.focus()
        return
      }
    } else if (active !== from) return // focus went somewhere on purpose
    if (frames > 0) focusAfterTap(from, frames - 1)
  })
}

/** Task 294 (round 4): a door that leaves the screen with what it stood in
    (hidden with the Week under its line, or gone with its view) lands focus
    on what it opened, where focus is lost at the next frame: on the page
    itself, or on an element that lays out nothing. Focus the owner has
    elsewhere stays. */
export function landFocus(to: () => HTMLElement | null | undefined): void {
  requestAnimationFrame(() => {
    const active = document.activeElement
    if (active && active !== document.body && active.getClientRects().length) return
    const el = to()
    if (el && el.tabIndex < 0) el.tabIndex = -1
    el?.focus({ preventScroll: true })
  })
}
