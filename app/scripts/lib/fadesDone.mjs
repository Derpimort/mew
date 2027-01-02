/* Waits until the CSS transitions running now have finished: the fades a
   hover or a focus has just started. A fixed wait races them, because the
   page's animation clock moves only when a frame is drawn: one long frame
   right after the style changes leaves a fade part-way at the read, whatever
   the wall clock says. A transition cancelled in the meantime counts as done.
   The app's longest transition is 0.6 s, so this returns within that. */
export const fadesDone = (page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.finished.catch(() => {}))
    )
  )
