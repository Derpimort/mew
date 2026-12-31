/* Layers (task 91): every surface that opens over the page or over part of it —
   a dialog, the palette, the Week dock, the dial card, Settings, an editor —
   opens and closes the same way for a keyboard owner, so a key never acts on
   something they cannot see and focus never falls to nowhere:

   - on open, focus moves in: to `initial()`, else (a dialog) its first control;
   - a dialog (`modal`) holds focus: Tab and Shift+Tab wrap inside it, and the
     page around it is inert (no tap, no key, no screen-reader stop) until it
     closes — the same `inert` the follower tab uses;
   - Escape closes the top layer only: ONE handler, on the window, ahead of every
     other key handler. A dialog always answers it; a layer that pins over part
     of the page answers when focus is inside it or on what it belongs to (the
     block a dock card shows), or when focus is nowhere. Above them all, a live
     gesture (a block drag, from its press to its release: holdEscape): Escape
     cancels it, and nothing else closes on that press;
   - on close, focus returns to the control that opened it while it is still
     there, else to `returnTo()` (that control remounted, or the neighbour of a
     block that went), else `fallback()`, else the chat input — and only when
     the close left focus nowhere or inside the layer, so a close that already
     moved focus on purpose (the palette drafting into the chat) keeps it;
   - React runs a child's effects before its parent's, so a layer can open
     around one that is already open: Settings mounting with the key offer's
     field or its key setup in it. It goes under the open layers that sit inside
     it, and under an open dialog it is not inside, leaving focus where they put it
     (openAt). A popover inside a dialog stays above that dialog.

   The rules are pure functions below (escapeTarget, trapStep, neighbourOf, openAt), so
   they are tested without a browser; the browser proof is e2e/keys-focus.spec.ts. */

import { useEffect, useRef } from 'react'

/* ── the pure rules ──────────────────────────────────────────────────── */

export interface LayerLike {
  modal: boolean
  /** true when focus on `el` belongs to this layer */
  holds: (el: Element) => boolean
}

/** The layer Escape closes: from the top, the first dialog, or the first layer
    that holds the focus; the top one when focus is nowhere (null). */
export function escapeTarget<L extends LayerLike>(stack: readonly L[], active: Element | null) {
  if (!stack.length) return null
  if (!active) return stack[stack.length - 1]
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].modal || stack[i].holds(active)) return stack[i]
  }
  return null
}

/** Where a layer that opens goes in the stack (top = stack.length): under the
    run of open layers at the top that `under` names (they sit inside it, or are
    dialogs it opened behind), so the inner one keeps Escape first. */
export function openAt<L>(stack: readonly L[], under: (l: L) => boolean): number {
  let at = stack.length
  while (at > 0 && under(stack[at - 1])) at--
  return at
}

/** Tab's stop inside a dialog: wraps at either end, and comes in from outside at
    the first (or, going back, the last) stop. null = the browser's own move is
    already inside. */
export function trapStep<T>(stops: readonly T[], active: T | null, back: boolean): T | null {
  if (!stops.length) return null
  const i = active == null ? -1 : stops.indexOf(active)
  if (i < 0) return back ? stops[stops.length - 1] : stops[0]
  if (back && i === 0) return stops[stops.length - 1]
  if (!back && i === stops.length - 1) return stops[0]
  return null
}

/** Where focus goes after an act on `id`: the item itself while it is still
    there, else the nearest that was after it, else the nearest before it, else
    the first that is left (null for an empty list). */
export function neighbourOf<T>(before: readonly T[], id: T, now: readonly T[]): T | null {
  if (now.includes(id)) return id
  const at = before.indexOf(id)
  if (at >= 0) {
    for (let j = at + 1; j < before.length; j++) if (now.includes(before[j])) return before[j]
    for (let j = at - 1; j >= 0; j--) if (now.includes(before[j])) return before[j]
  }
  return now[0] ?? null
}

/* ── the browser side ────────────────────────────────────────────────── */

export interface LayerSpec {
  /** the layer's own element */
  root: () => Element | null
  /** the owner's own close (Escape calls it) */
  close: () => void
  /** a dialog: focus is held inside and the page around it is inert */
  modal?: boolean
  /** where focus goes on open (a dialog's default: its first control) */
  initial?: () => Element | null
  /** where focus goes on close when the control that opened it is gone (it
      remounted elsewhere, or a block went and its neighbour takes focus). Read
      from the last render the layer was open in. */
  returnTo?: () => Element | null
  /** where focus goes on close when the opener is gone (default: the chat input) */
  fallback?: () => Element | null
  /** what else this layer belongs to, for Escape: the block or arc it shows, or
      'page' for a layer that is the page itself (Settings) */
  scope?: 'page' | (() => (Element | null)[])
}

interface Layer extends LayerLike {
  spec: () => LayerSpec
  opener: Element | null
  inerted: Element[]
}

const stack: Layer[] = []

const FOCUSABLE =
  'a[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable="true"]'

/** the Tab stops inside `root`, in document order */
export function tabStops(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !(el as HTMLButtonElement).disabled &&
      !el.closest('[inert]') &&
      el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility !== 'hidden'
  )
}

const live = (el: Element | null | undefined): el is HTMLElement | SVGElement =>
  !!el && el.isConnected && !el.closest('[inert]') && 'focus' in el

/** focus `el` if it can take it; true when it did */
export function focusEl(el: Element | null | undefined): boolean {
  if (!live(el)) return false
  el.focus({ preventScroll: false })
  return document.activeElement === el
}

/** the chat input, the app's home position for focus */
export const chatInput = () => document.querySelector<HTMLElement>('.prompt-row textarea')

/** Focus what `find` returns as soon as it is on the page (a page or a lazy
    chunk may still be mounting): every frame, up to `ms`. */
export function focusSoon(find: () => Element | null | undefined, ms = 1500) {
  const until = performance.now() + ms
  const tryNow = () => {
    if (focusEl(find())) return
    if (performance.now() < until) requestAnimationFrame(tryNow)
  }
  tryNow()
}

/** focus is nowhere: on the page's body, or on an element that left the page */
const nowhere = () => {
  const a = document.activeElement
  return !a || a === document.body || !a.isConnected
}

/** Move focus into a dialog: its `initial`, else its first stop, else itself.
    true when focus is inside it afterwards. A named place that is there but
    cannot take focus yet (behind the boot curtain, mid-mount) is waited for:
    focus stays where it is and this returns false, so a caller that retries
    (focusIntoSoon) lands it there, never on another stop first. */
export function focusInto(root: Element | null, initial?: () => Element | null): boolean {
  if (!root) return false
  const named = initial?.()
  if (focusEl(named)) return true
  if (named && root.contains(named)) return false
  const [first] = tabStops(root)
  if (focusEl(first)) return true
  if (root instanceof HTMLElement) {
    if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1')
    root.focus()
  }
  return root.contains(document.activeElement)
}

/* A dialog that opens while the app is still behind the boot curtain (the
   first-run tour) cannot take focus yet: an element that is not shown refuses
   it. So the move in is tried every frame until it lands, for a few seconds,
   and stops at once if focus is already inside. It waits for the named first
   place (the tour's "Next", never "Skip all"); only when the window ends
   without it does focus take the dialog's first stop. */
export function focusIntoSoon(root: Element, initial?: () => Element | null, ms = 4000) {
  const until = performance.now() + ms
  const tryNow = () => {
    if (!root.isConnected || root.contains(document.activeElement)) return
    if (focusInto(root, initial)) return
    if (performance.now() < until) requestAnimationFrame(tryNow)
    else focusInto(root)
  }
  tryNow()
}

function inertAround(root: Element): Element[] {
  const set: Element[] = []
  for (let n: Element | null = root; n && n !== document.body; n = n.parentElement) {
    const parent: Element | null = n.parentElement
    if (!parent) break
    for (const sib of Array.from(parent.children) as Element[]) {
      if (sib === n || sib.hasAttribute('inert') || /^(SCRIPT|STYLE|LINK)$/.test(sib.tagName))
        continue
      sib.setAttribute('inert', '')
      set.push(sib)
    }
  }
  return set
}

/* the live gesture's cancel, while one is held (holdEscape) */
let gesture: (() => void) | null = null

/** A gesture (a block drag) is the top layer for Escape from its press to its
    release (task 91, review B1): Escape cancels it, and no layer closes on
    that press. The returned function lets go. */
export function holdEscape(cancel: () => void): () => void {
  gesture = cancel
  return () => {
    if (gesture === cancel) gesture = null
  }
}

function onKeyDown(e: KeyboardEvent) {
  if (e.isComposing) return
  if (e.key === 'Escape') {
    if (gesture) {
      const cancel = gesture
      gesture = null
      e.preventDefault()
      e.stopImmediatePropagation()
      cancel()
      return
    }
    const top = escapeTarget(stack, nowhere() ? null : document.activeElement)
    if (!top) return
    e.preventDefault()
    e.stopImmediatePropagation()
    top.spec().close()
    return
  }
  if (e.key !== 'Tab') return
  const top = stack[stack.length - 1]
  if (!top?.modal) return
  const root = top.spec().root()
  if (!root) return
  const stops = tabStops(root)
  const active = document.activeElement as HTMLElement | null
  const next = trapStep(stops, active && root.contains(active) ? active : null, e.shiftKey)
  if (!stops.length || next) e.preventDefault()
  if (next) next.focus()
}

/* a focus move behind an open dialog (a timer, a frame callback) comes back in */
function onFocusIn(e: FocusEvent) {
  const top = stack[stack.length - 1]
  if (!top?.modal) return
  const root = top.spec().root()
  if (root && e.target instanceof Node && !root.contains(e.target))
    focusIntoSoon(root, top.spec().initial)
}

let listening = false
function listen() {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('keydown', onKeyDown, true)
  document.addEventListener('focusin', onFocusIn, true)
}

/** true while a dialog is open: a global hotkey stays quiet behind it */
export const dialogOpen = () => stack.some((l) => l.modal)

/** Open a layer; the returned function closes it (focus as described above). */
export function openLayer(spec: () => LayerSpec): () => void {
  listen()
  const s = spec()
  const opener = nowhere() ? null : document.activeElement
  const layer: Layer = {
    spec,
    opener,
    modal: !!s.modal,
    inerted: [],
    holds: (el) => {
      const cur = spec()
      if (cur.scope === 'page') return true
      if (cur.root()?.contains(el)) return true
      return (cur.scope?.() ?? []).some((x) => !!x && (x === el || x.contains(el)))
    },
  }
  const root = s.root()
  const at = openAt(stack, (l) => {
    const inner = l.spec().root()
    return (
      (!!root && !!inner && inner !== root && root.contains(inner)) ||
      (l.modal && !s.modal && !(inner && root && inner.contains(root)))
    )
  })
  stack.splice(at, 0, layer)
  /* a layer that went under one already open leaves focus where that one put it */
  const top = at === stack.length - 1
  if (s.modal && root) {
    layer.inerted = inertAround(root)
    if (top) focusIntoSoon(root, s.initial)
  } else if (s.initial && top) {
    focusSoon(s.initial)
  }

  return () => {
    const at = stack.indexOf(layer)
    if (at < 0) return
    stack.splice(at, 1)
    for (const el of layer.inerted) el.removeAttribute('inert')
    const cur = spec()
    const was = cur.root()
    const active = document.activeElement
    if (!nowhere() && !(was && active && was.contains(active))) return
    const back = [() => layer.opener, cur.returnTo, cur.fallback ?? chatInput]
    if (back.some((find) => focusEl(find?.()))) return
    /* nothing there yet (a page still mounting): the first that turns up */
    focusSoon(() => cur.returnTo?.() ?? (cur.fallback ?? chatInput)())
  }
}

/** React: a layer that is open while `open` is true. `spec` may change between
    renders; the layer always reads the latest. */
export function useLayer(open: boolean, spec: LayerSpec) {
  const ref = useRef(spec)
  useEffect(() => {
    ref.current = spec
  })
  useEffect(() => {
    if (!open) return
    return openLayer(() => ref.current)
  }, [open])
}
