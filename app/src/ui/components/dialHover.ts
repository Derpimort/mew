/* Task 248: the dial's hover look (.nx-stage[data-dial-hover], focus.css: the callouts and the
   focus chip shown) follows the pointer: on at React's enter, off at its leave.
   Red first: this is the behaviour as it was, so the rows in __tests__/dialHover.test.ts read it. */

/** the pointer came onto the dial: its hover look is on */
export function dialHoverOn(stage: HTMLElement, _doc?: EventTarget): void {
  stage.dataset.dialHover = 'true'
}

/** the pointer left the dial: its hover look is off */
export function dialHoverOff(stage: HTMLElement): void {
  stage.dataset.dialHover = 'false'
}
