import { useLayoutEffect, useRef } from 'react'

/* A block card hands focus back to what opened it when it closes (WCAG 2.4.3),
   in every Focus mode: the dial's card and the view's own. What had focus when
   the card opened (a row, an arc, the panel title, a chip) is remembered. When
   the card closes and focus fell to the page with it (its × or an action went
   with the card), focus goes back there; a close by a press elsewhere leaves
   focus where that press put it. */
export function useReturnFocus(openId: string | null) {
  const opener = useRef<HTMLElement | SVGElement | null>(null)
  const shown = useRef<string | null>(null)
  useLayoutEffect(() => {
    const active = document.activeElement
    if (openId && openId !== shown.current) {
      if (
        (active instanceof HTMLElement || active instanceof SVGElement) &&
        active !== document.body &&
        !active.closest('.nx-card')
      )
        opener.current = active
    }
    if (!openId && shown.current) {
      const target = opener.current
      opener.current = null
      if (target?.isConnected && (!active || active === document.body)) target.focus()
    }
    shown.current = openId
  }, [openId])
}
