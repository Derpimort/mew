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
   takes focus and selects itself, to copy by hand: on a card or a list row
   beside the chip, and in a reply on a line of its own under the text
   (ReplyCopies), so it covers no text and the link still opens. The chip
   always sits beside its link, never inside it: the desktop's link hook opens
   whatever <a> a click lands in. */
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type InputHTMLAttributes,
  type ReactNode,
  type SetStateAction,
} from 'react'
import { copyText } from '../../adapters/clipboard'
/* the line a copy leaves (on a card, beside the chip; elsewhere, spoken), the
   same for every copy of a link in the app */
import { COPIED, COPY_BY_HAND } from '../copyWords'

/** A copy chip's spoken name: what the tap copies, then what the link opens. */
const copyLinkName = (what: string): string => `copy link: ${what}`

type Outcome = { url: string; ok: boolean } | null

/** The chip's tap: the write starts in the tap's own turn (a webview asks for
    a user gesture), and its outcome is kept for the address it copied. */
function useCopy(url: string, after?: (ok: boolean) => void) {
  const [copied, setCopied] = useState<Outcome>(null)
  const outcome = copied?.url === url ? copied : null
  const copy = () =>
    void copyText(url).then((ok) => {
      setCopied({ url, ok })
      after?.(ok)
    })
  return { outcome, copy }
}

/** The read-only field a refused copy leaves: it takes focus and selects the
    address, so Ctrl+C copies it. */
function ByHand({
  url,
  what,
  className,
  ...on
}: { url: string; what: string; className?: string } & Pick<
  InputHTMLAttributes<HTMLInputElement>,
  'onKeyDown'
>) {
  return (
    <input
      className={className ? `keyfield ${className}` : 'keyfield'}
      readOnly
      aria-label={`link: ${what}`}
      value={url}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      {...on}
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

/** What a refused copy in a reply's running text asks for: its address on a
    line of its own, and the chip that asked (focus goes back to it). */
interface ByHandAsk {
  url: string
  what: string
  chip: HTMLButtonElement | null
  /** the link that asked (useId), whose chip stays shown meanwhile */
  from: string
  /** this ask's own number: a second refused tap brings a fresh field */
  n: number
}
type SetAsk = Dispatch<SetStateAction<ByHandAsk | null>>
const ReplyByHand = createContext<{ ask: ByHandAsk | null; setAsk: SetAsk } | null>(null)
let asks = 0

/** A reply's text, with the line a refused copy in it leaves: the address in
    a read-only field under the reply, in flow, so it covers no text and no
    link. Its ways out are in ByHandLine. */
export function ReplyCopies({ children }: { children: ReactNode }) {
  const [ask, setAsk] = useState<ByHandAsk | null>(null)
  const reply = useMemo(() => ({ ask, setAsk }), [ask])
  return (
    <ReplyByHand.Provider value={reply}>
      {children}
      {ask && <ByHandLine key={ask.n} ask={ask} setAsk={setAsk} />}
    </ReplyByHand.Provider>
  )
}

/** The field goes on a copy of its link that works (its chip says so), on
    Escape in the reply's text or on the page itself (from the field, focus
    goes back to the chip that asked), when focus leaves the reply by
    keyboard, or once a click that ended outside the reply is done. A press never takes it: at the log's end the log keeps its end,
    so the field's line going mid-press would move the reply under the pointer
    and the click would miss. A press inside the reply (its link, a chip)
    keeps it. */
function ByHandLine({ ask, setAsk }: { ask: ByHandAsk; setAsk: SetAsk }) {
  const line = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const here = line.current
    const reply = here?.closest<HTMLElement>('[role="article"]') ?? here?.parentElement
    /* the reply's text: its links, their chips and this line. Escape is heard
       here alone, so a control of the reply's own outside it (the sources
       list) keeps its Escape */
    const text = here?.parentElement
    if (!reply || !text) return
    const done = () => setAsk((now) => (now === ask ? null : now))
    const inside = (node: EventTarget | null) => node instanceof Node && reply.contains(node)
    /* a pointer is down: focus moving now is the press's, not the keyboard's */
    let pressed = false
    let after = 0
    const press = () => {
      pressed = true
    }
    const release = (e: PointerEvent) => {
      pressed = false
      /* after the click this release makes, so the click lands first */
      if (!inside(e.target)) after = window.setTimeout(done)
    }
    const drop = () => {
      pressed = false
    }
    /* a switch to another window is not leaving the reply */
    const leave = (e: FocusEvent) => {
      if (!pressed && document.hasFocus() && !inside(e.relatedTarget)) done()
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      e.stopPropagation()
      /* from the field, focus goes back to the chip; elsewhere it stays */
      if (e.target instanceof Node && here?.contains(e.target)) ask.chip?.focus()
      done()
    }
    /* after a press on the reply's own words focus is on the page itself,
       which no reply hears: Escape there takes the field too */
    const loose = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (e.target === document.body || e.target === document.documentElement) done()
    }
    window.addEventListener('pointerdown', press, true)
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', drop, true)
    window.addEventListener('blur', drop)
    reply.addEventListener('focusout', leave)
    text.addEventListener('keydown', escape)
    document.addEventListener('keydown', loose)
    return () => {
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', drop, true)
      window.removeEventListener('blur', drop)
      reply.removeEventListener('focusout', leave)
      text.removeEventListener('keydown', escape)
      document.removeEventListener('keydown', loose)
      window.clearTimeout(after)
    }
  }, [ask, setAsk])
  return (
    <div ref={line} className="md-byhand">
      <ByHand url={ask.url} what={ask.what} className="link-copy-field" />
    </div>
  )
}

/** A link in a reply's running text with its copy chip after it, shown while
    the link or the chip is hovered or holds focus (primitives.css), and while
    its by-hand line is up. A refused copy asks the reply for that line
    (ReplyCopies); one that works takes it away. */
export function InlineLinkCopy({
  url,
  what,
  children,
}: {
  url: string
  what: string
  children: ReactNode
}) {
  const reply = useContext(ReplyByHand)
  const id = useId()
  const chip = useRef<HTMLButtonElement>(null)
  const { outcome, copy } = useCopy(url, (ok) =>
    reply?.setAsk(
      ok
        ? /* its own field only: another link's field is that chip's to end */
          (now) => (now?.from === id ? null : now)
        : { url, what, chip: chip.current, from: id, n: ++asks }
    )
  )
  const pop = useRef<HTMLSpanElement>(null)
  /* the by-hand line under the reply can change the reply's width (the log
     gains a scrollbar): the shown chip fits itself again, in its usual spot */
  useLayoutEffect(() => {
    if (outcome && !outcome.ok) fitInside(pop.current)
  }, [outcome])
  return (
    <span
      className={reply?.ask?.from === id ? 'md-link-at asking' : 'md-link-at'}
      onPointerEnter={() => fitInside(pop.current)}
      onFocus={() => fitInside(pop.current)}
    >
      {children}
      <span ref={pop} className="link-copy-pop">
        <button
          ref={chip}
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
      </span>
    </span>
  )
}
