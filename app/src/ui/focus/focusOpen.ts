/* One way to open a block's card from outside the dial. When the dial is on
   screen it listens and opens its own card, exactly as a click on the arc does,
   so a row never stacks a second card beside the dial's. With the dial hidden
   nobody listens and the Focus view shows the card itself. Any mounted dial
   takes a request; there is only ever one dial, so the request reaches it. */
const listeners = new Set<(id: string) => void>()

export function onFocusOpen(listener: (id: string) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** true when the dial took the request */
export function requestFocusOpen(id: string): boolean {
  for (const listener of listeners) listener(id)
  return listeners.size > 0
}
