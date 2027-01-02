/* "copy link" (task 312), beside each door MEW opens to the system browser:
   a tap puts the exact address that door opens on the clipboard, for
   whichever browser or profile the owner wants it in. The sign-ins keep their
   own chip (SignInLinkChip: a live link with an end time); every other door
   is a fixed page or a link in a reply, and takes this one.

   Three looks, one behaviour:
   - 'card': the sign-in chip's look (.vis-chip det link-chip) with a line
     beside it, on a card (the plan cards, the key setup);
   - 'row': a compact chip, always shown (the sources list, the onboarding
     cards);
   - inline (InlineLinkCopy): the compact chip after a link in a reply's
     running text. It shows while the link or the chip is hovered or holds
     focus, and at rest it takes no room, so a reply with five links still
     reads as a reply. Tab reaches it right after its link.

   Each is a button named "copy link: <what it opens>", carrying the address
   it copies as its value (a row reads it beside the opener's). The address
   lives in the chip alone: no store, no log, no chat, no backup. When the
   webview refuses the clipboard, the address shows in a read-only field that
   takes focus and selects itself, to copy by hand. The chip always sits beside its
   link, never inside it: the desktop's link hook opens whatever <a> a click
   lands in. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { copyText } from '../../adapters/clipboard'
/* the line a copy leaves (on a card, beside the chip; elsewhere, spoken), the
   same for every copy of a link in the app */
import { COPIED, COPY_BY_HAND } from '../copyWords'

/** A copy chip's spoken name: what the tap copies, then what the link opens. */
const copyLinkName = (what: string): string => `copy link: ${what}`

type Outcome = { url: string; ok: boolean } | null

/** The chip's tap: the write starts in the tap's own turn (a webview asks for
    a user gesture), and its outcome is kept for the address it copied. */
function useCopy(url: string) {
  const [copied, setCopied] = useState<Outcome>(null)
  const outcome = copied?.url === url ? copied : null
  const copy = () => void copyText(url).then((ok) => setCopied({ url, ok }))
  return { outcome, copy }
}

/** The read-only field a refused copy leaves: it takes focus and selects the
    address, so Ctrl+C copies it. */
function ByHand({ url, what, className }: { url: string; what: string; className?: string }) {
  return (
    <input
      className={className ? `keyfield ${className}` : 'keyfield'}
      readOnly
      aria-label={`link: ${what}`}
      value={url}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
    />
  )
}

export interface CopyLinkChipProps {
  /** the address the door opens: the chip copies exactly this */
  url: string
  /** what the link opens, in its spoken name ("copy link: the ChatGPT usage page") */
  what: string
  /** 'card' (the sign-in chip's look, with its line beside it) or 'row' (compact) */
  look?: 'card' | 'row'
}

/** The copy chip for a door on a card or in a list: always shown. */
export function CopyLinkChip({ url, what, look = 'card' }: CopyLinkChipProps) {
  const { outcome, copy } = useCopy(url)
  const said = !outcome ? '' : outcome.ok ? COPIED : COPY_BY_HAND
  if (look === 'row')
    return (
      <span className="link-copy-row">
        <button
          type="button"
          className="link-copy"
          aria-label={copyLinkName(what)}
          value={url}
          onClick={copy}
        >
          {outcome?.ok ? 'copied' : 'copy link'}
        </button>
        <span role="status" className="sr-only">
          {said}
        </span>
        {outcome && !outcome.ok && <ByHand url={url} what={what} className="link-copy-field" />}
      </span>
    )
  return (
    <span className="link-copy-card mono">
      <button
        type="button"
        className="vis-chip det link-chip"
        aria-label={copyLinkName(what)}
        value={url}
        onClick={copy}
      >
        copy link
      </button>
      <span role="status" className="link-copy-said">
        {said}
      </span>
      {outcome && !outcome.ok && <ByHand url={url} what={what} />}
    </span>
  )
}

/** Keep the shown chip inside its reply: a link that ends near the column's
    edge would carry it past the edge, so it moves back in. */
function fitInside(pop: HTMLElement | null): void {
  if (!pop) return
  pop.style.removeProperty('translate')
  const bounds = (
    pop.closest('[role="article"]') ?? document.documentElement
  ).getBoundingClientRect()
  const box = pop.getBoundingClientRect()
  const shift =
    box.right > bounds.right
      ? Math.max(bounds.right - box.right, bounds.left - box.left)
      : box.left < bounds.left
        ? bounds.left - box.left
        : 0
  if (shift) pop.style.translate = `${Math.round(shift)}px 0`
}

/** A link in a reply's running text with its copy chip after it, shown while
    the link or the chip is hovered or holds focus (components.css). */
export function InlineLinkCopy({
  url,
  what,
  children,
}: {
  url: string
  what: string
  children: ReactNode
}) {
  const { outcome, copy } = useCopy(url)
  const pop = useRef<HTMLSpanElement>(null)
  const refused = !!outcome && !outcome.ok
  useLayoutEffect(() => {
    if (refused) fitInside(pop.current)
  }, [refused])
  return (
    <span
      className="md-link-at"
      onPointerEnter={() => fitInside(pop.current)}
      onFocus={() => fitInside(pop.current)}
    >
      {children}
      <span ref={pop} className="link-copy-pop">
        <button
          type="button"
          className="link-copy"
          aria-label={copyLinkName(what)}
          value={url}
          onClick={copy}
        >
          {outcome?.ok ? 'copied' : 'copy link'}
        </button>
        <span role="status" className="sr-only">
          {!outcome ? '' : outcome.ok ? COPIED : COPY_BY_HAND}
        </span>
        {refused && <ByHand url={url} what={what} className="link-copy-field" />}
      </span>
    </span>
  )
}
