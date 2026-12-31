/* Task 248: the dial's hover look (.nx-stage[data-dial-hover], focus.css: the callouts and the
   focus chip shown) follows the pointer: on at React's enter, off at its leave, and off at the
   first move the pointer makes off the dial while it is on. React's leave comes from the node the
   pointer leaves, and a node removed under the pointer (a card that closes) leaves none: a move
   off the dial in one step then brought no leave, and the look stayed on until the pointer next
   crossed the dial. The watch is the document's, for the pointer's moves, while the look is on:
   one per stage, and none once the look is off. */

const watches = new WeakMap<HTMLElement, () => void>()

/** the pointer came onto the dial: its hover look is on until the pointer is off the dial */
export function dialHoverOn(stage: HTMLElement, doc: EventTarget = document): void {
  stage.dataset.dialHover = 'true'
  watches.get(stage)?.()
  const move = (event: Event) => {
    if (!stage.contains(event.target as Node | null)) dialHoverOff(stage)
  }
  doc.addEventListener('mousemove', move, true)
  watches.set(stage, () => doc.removeEventListener('mousemove', move, true))
}

/** the pointer left the dial: its hover look is off */
export function dialHoverOff(stage: HTMLElement): void {
  stage.dataset.dialHover = 'false'
  watches.get(stage)?.()
  watches.delete(stage)
}

/** The stage's ref (review Y1). Red first: its cleanup does nothing yet. */
export function dialStage(stage: HTMLElement | null): (() => void) | undefined {
  return stage ? () => {} : undefined
}
