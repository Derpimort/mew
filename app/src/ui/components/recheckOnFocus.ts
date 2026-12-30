/** Run `check` each time `target` (the window) gets focus back; returns the stop. The
    Claude plan card checks Claude Code again this way when the owner comes back from
    installing, updating or signing in to it. */
export function recheckOnFocus(target: EventTarget, check: () => void): () => void {
  target.addEventListener('focus', check)
  return () => target.removeEventListener('focus', check)
}
