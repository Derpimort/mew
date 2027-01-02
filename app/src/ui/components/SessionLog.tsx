/* The session — `mew session — tty1` (DESIGN_LANGUAGE §4). The chat thread as
   a terminal log: you ❯ / mew ❯ lines, ★ mews, ✓ confirmations, nudges as
   steel cards with machined buttons, a composer that follows your typing.
   Same store, same nudge engine — only the skin changed.

   #250 (phase 1): the log renders a WINDOW, not the whole history. Only the
   newest page of pre-mount messages mounts; a "· earlier ·" sentinel above the
   list pages older rows in on scroll or click (position preserved). Rows are
   memoized, only post-mount rows animate, and a streaming turn re-renders the
   live row alone — see sessionWindow.ts for the pure rules. */

import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { m, useReducedMotion } from 'motion/react'
import { useMotionCold } from '../motion/lazyFeatures'
import { useMew, useLive, clockNow, takesSeat, wayBackHere, wayBackWords } from '../../state/store'
import { isTauri } from '../../adapters/desktop'
import { Button } from '../primitives/Button'
import { Markdown } from './Markdown'
import type { ChatChoice, ChatMessage, SourceRef } from '../../domain/types'
import { choicePicked, choicesLast, lastUserIndex, nudgesAskedAgain } from '../../domain/choices'
import {
  clearOptionPreview,
  optionKey,
  optionPreviewHandlers,
  subscribeOptionPreview,
  useClearSpentPreviews,
} from '../focus/optionPreview'
import { createLogFollow, followStore, STICK_THRESHOLD, type LogFollow } from './logFollow'
import { dayKey, fmtDowLong, fmtTime, minOfDay } from '../../domain/time'
import { TOOL_ERROR_NOTE, TOOL_INTERRUPTED_NOTE } from '../../domain/toolCard'
import { blocksForDay } from '../../domain/week'
import { sourceRows, sourcesKey, sourcesLabel, sourcesName, type SourceRow } from './sourceList'
import { streamAnnouncement } from './sessionAnnounce'
import { cardCase } from './cardCase'
import { nudgeSubject } from './nudgeSubject'
import { CHAT_INPUT_ID } from './chatInputId'
import { focusAfterTap, landFocus } from './focusAfterTap'
import {
  PAGE,
  historyCount,
  isFreshMessage,
  liveTail,
  makeWindowSourceSelector,
  windowStart,
} from './sessionWindow'
import { collapseToolRuns } from './toolSteps'
import { LinkNoteSlot } from './LinkNote'
import { SignInLinkChip } from './SignInLinkChip'
import { CopyLinkChip } from './CopyLinkChip'
import { browserUrl } from '../../domain/links'
import { GOOGLE_SIGN_IN } from '../../adapters/signInLink'

/** id the prompt's aria-describedby points at, so a screen reader reads the
    ⌘K / shift+↵ hint line after the textarea's own label. */
const PROMPT_HINTS_ID = 'prompt-hints'
/* The plan-mode scenario picker is lazy (#340): its cards + strip geometry only
   render when a mew message carries `scenarios` (plan mode), so they stay off
   the entry chunk and out of every keyless/no-plan session. Mounted only inside
   the guard below, so the common path never triggers the fetch or the fallback;
   the null fallback lets the cards land a frame after the row — the row's own
   entrance motion already covers that beat — and once the chunk is cached a
   re-mount (windowing) resolves synchronously. */
const ScenarioCards = lazy(() =>
  import('./ScenarioPicker').then((m) => ({ default: m.ScenarioCards }))
)

/** `open`: the page opened a folded chat (MainPage), so a jump that waited runs */
export function SessionLog({ open }: { open?: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  /* sticky-bottom state: are we pinned to the latest line, or has the user
     scrolled up to read history? `atBottom` drives both the auto-scroll and
     the "↓ new" affordance. A ref mirrors it so the growth observer reads
     the live value without re-subscribing. */
  const [atBottom, setAtBottom] = useState(true)
  const atBottomRef = useRef(true)
  /* SEC 3, B2: a jump to one message (an unanswered offer, a nudge opened from
     elsewhere) holds the view on it. Rows that land after it, such as a nudge
     flushed in the same tick, grow the log below it without taking the scroll,
     and the "↓ new" pill says they are there. The hold ends at the owner's own
     touch: a scroll, a tap or a key in the log or the compose box, or the pill;
     from there the log follows only if the view is at its end. */
  const holdRef = useRef(false)
  const holdView = useCallback(() => {
    holdRef.current = true
    atBottomRef.current = false
  }, [])
  const releaseHold = useCallback(() => {
    holdRef.current = false
  }, [])
  /* task 220: pinned to the end, the log follows its growth, except under an
     option's preview while MEW posts by itself (logFollow.ts) */
  const followRef = useRef<LogFollow | null>(null)
  followRef.current ??= createLogFollow(() => scrollRef.current, followStore())

  const isNearBottom = (el: HTMLDivElement) =>
    el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD

  const stickToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = scrollRef.current
    if (!el) return
    holdRef.current = false
    el.scrollTo({ top: el.scrollHeight, behavior })
    atBottomRef.current = true
    setAtBottom(true)
  }, [])

  const onScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const near = followRef.current?.scrolled(atBottomRef.current) ?? isNearBottom(el)
    atBottomRef.current = near
    setAtBottom(near)
  }, [])

  /* follow the log as it grows — by watching the DOM, not the store. New rows,
     streamed tokens, the thinking row: anything that makes the log taller
     re-sticks the view while we're pinned; scrolled up, nothing yanks. (This
     shell subscribes to no per-turn state at all, so a streaming turn never
     re-renders it — the ResizeObserver is what keeps the follow behavior.)
     Firing on observe() also handles the initial jump-to-latest at mount.
     Paging older rows in resizes the log too, but paging only happens while
     scrolled up (not at bottom), so the two never fight. */
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    /* by ROLE, not class: the day header is `.log cm` too and sits first in the
       scroller — observing it would watch a node that never grows */
    const logEl = el.querySelector('[role="log"]')
    if (!logEl) return
    const ro = new ResizeObserver(() => {
      /* held on a message: the view stays, and the pill shows what landed below */
      if (holdRef.current) {
        const near = isNearBottom(el)
        atBottomRef.current = near
        setAtBottom(near)
      } else if (atBottomRef.current) followRef.current?.grew()
    })
    ro.observe(logEl)
    return () => ro.disconnect()
  }, [])

  /* the preview the log held for went: the view takes the log's end then, if
     it still follows (task 220) */
  useEffect(
    () =>
      subscribeOptionPreview(() =>
        followRef.current?.previewChanged(atBottomRef.current && !holdRef.current)
      ),
    []
  )

  /* ⌘K / Ctrl+K is the command palette's (task 91): one handler owns the key.
     This one used to focus the prompt first, so the palette's Escape "restored"
     focus to the chat input instead of to where the owner was. */

  return (
    <>
      <div className="trm-bar">
        <span className="dots">
          <span />
          <span />
          <span />
        </span>
        <span>mew session — tty1</span>
        <span style={{ marginLeft: 'auto' }}>
          <kbd>⌘K</kbd>
        </span>
      </div>
      <div className="session-wrap">
        <div
          className="session-scroll"
          ref={scrollRef}
          onScroll={onScroll}
          onWheel={releaseHold}
          onTouchStart={releaseHold}
          onPointerDown={releaseHold}
          onKeyDown={releaseHold}
        >
          <DayHeader />
          <LogList onJump={holdView} open={open} />
        </div>
        <TurnAnnouncer />
        {/* a button that says what it does (task 92): the log itself reads each
            new line as it lands, so the pill is no status of its own */}
        {!atBottom && (
          <button
            type="button"
            className="scroll-new"
            aria-label="show the new messages"
            onClick={() => stickToBottom('smooth')}
          >
            ↓ new
          </button>
        )}
      </div>
      <div className="session-compose" onKeyDown={releaseHold} onPointerDown={releaseHold}>
        <Prompt inputRef={inputRef} />
      </div>
    </>
  )
}

/* one assertive announcement per turn: a screen reader hears "mew is
   responding…" the moment the turn starts, then "response complete" once it
   settles. The visible thinking row is `aria-hidden` (its dots/label would
   read as noise), so this hidden region is the single spoken signal — driven
   off `thinking` alone, so it fires within a frame of thinking=true. Its own
   component so the shell above stays free of turn state. */
function TurnAnnouncer() {
  const thinking = useMew((s) => s.thinking)
  const [streamMsg, setStreamMsg] = useState('')
  const wasThinking = useRef(false)
  useEffect(() => {
    setStreamMsg((prev) => streamAnnouncement(prev, wasThinking.current, thinking))
    wasThinking.current = thinking
  }, [thinking])
  return (
    <div
      aria-live="assertive"
      aria-atomic="true"
      style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, overflow: 'hidden' }}
    >
      {streamMsg}
    </div>
  )
}

/* The store-connected side of the window: owns how many pages are revealed,
   keeps the reader's place when a page prepends, pages automatically when the
   sentinel scrolls into view, and widens the window when a jump (scrollToMsgId)
   targets a row above it. Subscribes to chat through the memoizing window
   selector, so per-chunk stream updates never reach it (sessionWindow.ts). */
const LogList = memo(function LogList({ onJump, open }: { onJump: () => void; open?: boolean }) {
  const chat = useMew(useMemo(() => makeWindowSourceSelector(), []))
  const thinking = useMew((s) => s.thinking)
  const scrollToMsgId = useMew((s) => s.scrollToMsgId)
  const clearScroll = useMew((s) => s.clearScroll)
  /* the stored tier of "earlier" (#250 phase 2): boot hydrates only the newest
     page of chat, so once the in-memory head is exhausted the sentinel keeps
     going — each trigger pulls the previous page out of Dexie and prepends it,
     with the same scroll-restore the in-memory path uses. */
  const chatHasEarlier = useMew((s) => s.chatHasEarlier)
  const loadEarlierChat = useMew((s) => s.loadEarlierChat)
  /* the one boundary (#250): captured once at mount — rows at or before it are
     history (windowed, static, silent), rows after it are fresh (always shown,
     animated, announced). On the store's clock, which ?t= may offset. */
  const [mountedAt] = useState(() => clockNow())
  const [pages, setPages] = useState(1)
  const logRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLButtonElement>(null)
  /* scroll metrics captured when a page-in is REQUESTED — the prepend lands a
     render later, and the delta between these and the post-render metrics is
     exactly what the scroll position must absorb. start/headId pin WHICH
     change to absorb: a stored page is a whole roundtrip away, and an append
     that lands meanwhile must not consume the restore (it added height BELOW
     the reader, not above). */
  const pendingRestore = useRef<{
    top: number
    height: number
    refocus: boolean
    start: number
    headId: string | null
  } | null>(null)
  const storeLoadPending = useRef(false)

  const boundary = historyCount(chat, mountedAt)
  const start = windowStart(boundary, pages)

  const loadEarlier = useCallback(() => {
    const el = logRef.current?.closest<HTMLElement>('.session-scroll')
    const restore = {
      top: el?.scrollTop ?? 0,
      height: el?.scrollHeight ?? 0,
      /* a keyboard reader on the button loses it if this page-in exhausts
         history (the button unmounts) — hand focus to the beginning marker */
      refocus: typeof document !== 'undefined' && document.activeElement === sentinelRef.current,
      start,
      headId: chat[0]?.id ?? null,
    }
    if (start > 0) {
      /* rows already in memory — reveal the next page of them */
      pendingRestore.current = restore
      setPages((p) => p + 1)
      return
    }
    if (!chatHasEarlier || storeLoadPending.current) return
    /* in-memory head exhausted — page the previous slice out of storage; the
       prepend lands async, so the restore parks until those rows render */
    storeLoadPending.current = true
    pendingRestore.current = restore
    void loadEarlierChat().then((added) => {
      storeLoadPending.current = false
      if (added > 0) setPages((p) => p + Math.ceil(added / PAGE))
      else pendingRestore.current = null // nothing arrived — nothing to absorb
    })
  }, [start, chat, chatHasEarlier, loadEarlierChat])

  /* keep the reader's place while an older page prepends: same content point,
     shifted by exactly the height the new rows added above it. (The scroller
     carries `overflow-anchor: none`, so this restore is the single authority —
     the browser's own anchoring never double-compensates.) A stored page-in
     keeps start at 0 while chat itself grows, so the effect keys on both —
     and consumes the restore only once the change it was armed for landed
     (start narrowed, or a new head prepended), letting appends pass through. */
  useLayoutEffect(() => {
    const pending = pendingRestore.current
    if (!pending) return
    const el = logRef.current?.closest<HTMLElement>('.session-scroll')
    if (start >= pending.start && (chat[0]?.id ?? null) === pending.headId) {
      /* an append passed through while the stored page was in flight — its
         height sits BELOW the reader, so re-base the captured metrics and
         keep waiting; the eventual prepend delta stays exact */
      if (el) {
        pending.top = el.scrollTop
        pending.height = el.scrollHeight
      }
      return
    }
    pendingRestore.current = null
    if (!el) return
    if (pending.refocus && start === 0 && !chatHasEarlier)
      logRef.current?.querySelector<HTMLElement>('.log-beginning')?.focus({ preventScroll: true })
    el.scrollTop = pending.top + (el.scrollHeight - pending.height)
  }, [start, chat, chatHasEarlier])

  /* scrolling the sentinel into view pages history in hands-free; the click
     path stays for keyboards and short logs. Only while the reader has left
     the live bottom — a log that fits its viewport must not page itself. */
  const hasEarlier = start > 0 || chatHasEarlier
  useEffect(() => {
    if (!hasEarlier) return
    const btn = sentinelRef.current
    if (!btn || typeof IntersectionObserver === 'undefined') return
    const el = btn.closest<HTMLElement>('.session-scroll')
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          if (el && el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD) continue
          loadEarlier()
        }
      },
      /* pre-fetch a beat before the reader hits the top edge */
      { root: el ?? null, rootMargin: '120px 0px 0px 0px' }
    )
    io.observe(btn)
    return () => io.disconnect()
  }, [hasEarlier, loadEarlier])

  /* an explicit jump (a nudge clicked elsewhere) always wins — and if the
     target sits above the window, widen the window first; this effect re-runs
     once the rows exist, then scrolls. */
  useEffect(() => {
    if (!scrollToMsgId) return
    const idx = chat.findIndex((m) => m.id === scrollToMsgId)
    if (idx !== -1 && idx < start) {
      /* widening is imperative sequencing (reveal → wait for rows → scroll),
         not derived state — deferred a frame so it never cascades a render */
      const raf = requestAnimationFrame(() => setPages(Math.ceil((boundary - idx) / PAGE)))
      return () => cancelAnimationFrame(raf)
    }
    /* a row taller than the view shows from its first line (SEC 3, B2); the view
       holds there first, so rows landing below it in the same tick keep it */
    const row = logRef.current?.querySelector<HTMLElement>(`[data-msg="${scrollToMsgId}"]`)
    const view = logRef.current?.closest<HTMLElement>('.session-scroll')
    /* task 294 (round 2): the chat is folded (its view lays nothing out), so
       the jump waits; the page opens the chat on it, and `open` runs it again */
    if (row && view && !view.getClientRects().length) return
    if (row) onJump()
    /* round 4: a door hidden with the Week leaves focus nowhere; it lands
       on the row, so the next Tab reaches its chips */
    if (row) landFocus(() => row)
    if (row && view) view.scrollTo({ top: jumpTop(row, view), behavior: 'smooth' })
    else row?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    clearScroll()
  }, [scrollToMsgId, chat, start, boundary, clearScroll, onJump, open])

  return (
    <SessionWindow
      chat={chat}
      pages={pages}
      mountedAt={mountedAt}
      thinking={thinking}
      hasEarlierStored={chatHasEarlier}
      onEarlier={loadEarlier}
      logRef={logRef}
      sentinelRef={sentinelRef}
    />
  )
})

/* The windowed log itself — a pure function of its props (chat, pages,
   mountedAt), so the whole window contract is assertable from static markup
   (the vitest suite is headless; store setState is invisible to SSR, props
   never are). LogList feeds it live; tests feed it directly. */
export function SessionWindow({
  chat,
  pages,
  mountedAt,
  thinking,
  hasEarlierStored = false,
  onEarlier,
  logRef,
  sentinelRef,
}: {
  chat: ChatMessage[]
  pages: number
  mountedAt: number
  thinking: boolean
  /** Storage holds chat older than this array's head (#250 phase 2): keep the
      sentinel alive past the in-memory rows, and hold the beginning endstop
      until the stored tier is exhausted too. */
  hasEarlierStored?: boolean
  onEarlier?: () => void
  logRef?: React.Ref<HTMLDivElement>
  sentinelRef?: React.Ref<HTMLButtonElement>
}) {
  const reduceMotion = useReducedMotion()
  const boundary = historyCount(chat, mountedAt)
  const start = windowStart(boundary, pages)
  const history = chat.slice(start, boundary)
  const fresh = chat.slice(boundary)
  /* option-chip liveness (#254) against the WHOLE chat, not the window slice:
     a chips row is superseded once any newer user message exists — even one
     the window hasn't paged in / has scrolled past. One O(n) pass per render;
     rows are addressed by their chat-global index (start+j / boundary+j).
     Only rows carrying a pick surface — chips or scenario cards (#293), the
     same grammar — receive the flags (plain rows get constant false), so a
     user turn moving lastUser — or the per-turn thinking flip — never busts
     the memo of the thousand rows that don't care. */
  const lastUser = lastUserIndex(chat)
  const hasChoices = (m: ChatMessage) =>
    (m.choices?.length ?? 0) > 0 || (m.scenarios?.length ?? 0) > 0
  /* task 92: a nudge card a newer card asks again; its actions go inert */
  const askedAgain = useMemo(() => nudgesAskedAgain(chat), [chat])
  /* a way back that lasts (MEMORY S6b) stays live through newer messages */
  const supersededAt = (m: ChatMessage, globalIdx: number) =>
    m.role === 'nudge'
      ? askedAgain.has(m.id)
      : hasChoices(m) && globalIdx < lastUser && !choicesLast(m)
  /* the chat thread as a live log: new lines are announced politely and
     one at a time (aria-atomic=false), each row is its own article so a
     reader can step message-to-message; aria-busy parks those announcements
     while a turn is mid-stream. */
  return (
    <div
      ref={logRef}
      className="log"
      role="log"
      aria-live="polite"
      aria-atomic="false"
      aria-busy={thinking}
      aria-label="chat session"
      style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
    >
      {(start > 0 || hasEarlierStored) && (
        <button
          type="button"
          ref={sentinelRef}
          className="log-earlier"
          onClick={onEarlier}
          aria-label={`show ${start > 0 ? Math.min(PAGE, start) : PAGE} earlier messages`}
        >
          · earlier ·
        </button>
      )}
      {start === 0 && !hasEarlierStored && pages > 1 && boundary > 0 && (
        /* history fully paged in — memory AND storage — a quiet endstop;
           focusable so the reader who exhausted the sentinel hears where
           they landed */
        <div className="cm log-beginning" tabIndex={-1}>
          · beginning of session ·
        </div>
      )}
      {/* pre-mount history: windowed, and silent under aria-live so paging in
          fifty old rows never floods a screen reader — each row is still an
          article, so step-through (#173) walks them like any other. Runs of
          settled tool cards fold to one summary (#282, toolSteps.ts). */}
      <div aria-live="off" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {collapseToolRuns(history).map((item) =>
          item.kind === 'steps' ? (
            <StepsFold key={item.msgs[0].id} msgs={item.msgs} />
          ) : (
            <SessionRow
              key={item.msg.id}
              msg={item.msg}
              animate={false}
              superseded={supersededAt(item.msg, start + item.idx)}
              thinking={hasChoices(item.msg) && thinking}
            />
          )
        )}
      </div>
      {/* rows appended after mount: direct children of the polite region
          (announced), each landing like terminal output — blur-up entrance,
          once, unless the reader asked for reduced motion. A fold mounts plain
          (its cards already played their entrance when they landed live). */}
      {collapseToolRuns(fresh).map((item) =>
        item.kind === 'steps' ? (
          <StepsFold key={item.msgs[0].id} msgs={item.msgs} />
        ) : (
          <SessionRow
            key={item.msg.id}
            msg={item.msg}
            animate={!reduceMotion && isFreshMessage(item.msg.ts, mountedAt)}
            superseded={supersededAt(item.msg, boundary + item.idx)}
            thinking={hasChoices(item.msg) && thinking}
          />
        )
      )}
      {thinking && <LiveThinkingRow />}
    </div>
  )
}

/* One row of the window. React.memo is SOUND here (and on LogLine below)
   because chat is append-only and message objects are never mutated in place —
   the store replaces an object immutably when a message changes, so reference
   equality on `msg` is a complete change detector.

   The narrow `liveTail` subscription is the stream isolation (#250): while
   this message is the newest in the store — the one a live turn's flush()
   rewrites per chunk — the row reads it fresh itself. Every other row selects
   `null` forever, so a chunk re-renders exactly one row, and the list around
   it (whose window selector ignores live-tail churn) doesn't re-render at all. */
const SessionRow = memo(function SessionRow({
  msg,
  animate,
  superseded = false,
  thinking = false,
}: {
  msg: ChatMessage
  animate: boolean
  /** #254: a newer user message landed after this row — its option chips are
      inert. Kept in the default shallow memo comparison (no custom comparator)
      so the flip re-renders exactly the chips row it concerns; SessionWindow
      feeds plain rows a constant false, so their memo never notices. */
  superseded?: boolean
  /** #254: a turn is mewing — chips park while it runs; pickChoice would
      swallow a mid-turn click anyway (the composer itself never locks — #280
      queues instead). Same memo discipline as `superseded`: significant under
      the default shallow comparison, constant false for rows without choices. */
  thinking?: boolean
}) {
  const live = useMew((s) => liveTail(s.chat, msg.id))
  const row = live ?? msg
  /* PERF 5: a row that lands before Motion's animation features do renders
     plain, in its final state, rather than wait invisible for them */
  const cold = useMotionCold()
  if (!animate || cold) {
    /* history and paged-in rows: plain div — no motion instance for rows whose
       entrance moment is long past */
    return (
      <div>
        <LogLine msg={row} superseded={superseded} thinking={thinking} />
      </div>
    )
  }
  return (
    <m.div
      initial={{ opacity: 0, y: 6, filter: 'blur(3px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ duration: 0.25, ease: 'easeOut' }}
    >
      <LogLine msg={row} superseded={superseded} thinking={thinking} />
    </m.div>
  )
})

/* MEW's turn-in-flight line. Until tokens stream, a tasteful 3-dot pulse is the
   "typing" signal; a short working-status label (set by the executors) rides
   alongside it. It's `aria-hidden` — pulsing dots and a churning status label
   are visual noise to a reader; the turn's start/finish is spoken once by the
   assertive region in SessionLog instead. Once tokens land the reply text takes
   over and this row disappears. */
function ThinkingRow({ status }: { status: string | null }) {
  return (
    <div className="mew-thinking" aria-hidden="true">
      <span className="p-mew">mew</span> <span className="p-arr">❯</span>{' '}
      <span className="typing">
        <span className="dot" />
        <span className="dot" />
        <span className="dot" />
      </span>
      {status && <span className="working">{status}</span>}
    </div>
  )
}

/* the working label churns as executors run — its own narrow subscription so
   each change repaints this leaf, never the list above it */
function LiveThinkingRow() {
  const status = useMew((s) => s.workingStatus)
  return <ThinkingRow status={status} />
}

function DayHeader() {
  const blocks = useMew((s) => s.blocks)
  const nowMs = useMew((s) => s.nowMs)
  const live = useLive()
  const todayKey = dayKey(new Date(nowMs))
  const count = blocksForDay(blocks, todayKey).length
  const day = fmtDowLong(todayKey).toLowerCase()
  const mews = live.mewsToday
  /* a landmark a reader can skip past (or jump to) — the day's name labels the
     region, the counts ride in spans whose aria-label spells out the glyphs the
     terminal `·` separators leave implicit. */
  return (
    <section className="log cm" aria-label={`${day} summary`} style={{ flex: 'none' }}>
      # {day} ·{' '}
      <span aria-label={`${count} block${count === 1 ? '' : 's'}`}>
        {count} block{count === 1 ? '' : 's'}
      </span>{' '}
      ·{' '}
      <span aria-label={`${mews} mew${mews === 1 ? '' : 's'} today`}>
        {mews} mew{mews === 1 ? '' : 's'}
      </span>
    </section>
  )
}

/* >2 consecutive settled tool cards fold into one expandable summary (#282) —
   the native-<details> precedent set by the reasoning note: real DOM, keyboard
   and AT support for free. The <summary> is the control; its accessible name
   is its visible text ("n steps"). Folding replaces rows a reader already
   heard settle, so the fold itself stays quiet — expanding is the reader's
   own act. No motion wrapper: a fold never re-animates its cards. */
function StepsFold({ msgs }: { msgs: ChatMessage[] }) {
  return (
    <details className="tool-steps">
      <summary>{msgs.length} steps</summary>
      {msgs.map((m) => (
        <SessionRow key={m.id} msg={m} animate={false} />
      ))}
    </details>
  )
}

/** what a reader hears as the role on a message article — the UI's own words,
    not the raw enum, so a `user` line is announced "message from you …".
    (`tool` cards label themselves "mew action — …" and never reach this map,
    but the word stays honest: a card is mew acting.) */
const ROLE_WORD: Record<ChatMessage['role'], string> = {
  user: 'you',
  mew: 'mew',
  nudge: 'nudge',
  tool: 'mew',
}

/* Task 77 (H8): a row with a way back, as this tab shows it (wayBackHere):
   on the web, a chip shows only in the tab that holds its copy, and other
   tabs read where the copy is. The row in storage stays as it is. */
function useWayBackHere(msg: ChatMessage): ChatMessage {
  const restore = useMew((s) => s.restoreSnapshot?.id ?? null)
  /* task 197: an earlier restore's copy, held beside the last */
  const earlier = useMew((s) => s.restoreEarlier?.id)
  const putBack = useMew((s) => s.putBackSnapshot?.id ?? null)
  /* the words for a way back held elsewhere ride the backup chunk: a row
     that needs them asks, and reads them once they are in */
  const [wordsIn, setWordsIn] = useState(false)
  const shown = useMemo(
    () => wayBackHere(msg, { web: !isTauri(), restore, earlier, putBack }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- wordsIn: the chunk landed
    [msg, restore, earlier, putBack, wordsIn]
  )
  const asks = shown !== msg && !wordsIn
  useEffect(() => {
    if (asks) void wayBackWords().then(setWordsIn)
  }, [asks])
  return shown
}

/* Memoized (see SessionRow's note): messages are append-only and replaced
   immutably, never mutated — so `msg` reference equality is a sound bail-out
   and a list re-render touches O(changed) rows, not O(history). The #254 flag
   below rides the same default shallow comparison, so it stays significant. */
export const LogLine = memo(function LogLine({
  msg: stored,
  superseded = false,
  thinking = false,
}: {
  msg: ChatMessage
  /** List-level context from the window (#254): a newer user message landed
      after this row, so any option chips on it are inert. Rendering stays a
      pure function of props — the store's pickChoice re-derives the same law
      from the live chat, so a stale click can never act. On a nudge card
      (task 92): a newer card asks the same, and nudgeAction refuses this one. */
  superseded?: boolean
  /** Turn-level context from the window (#254): a turn is mewing, so chips
      park — what looks clickable must be clickable. Same pure-props seam as
      `superseded`. */
  thinking?: boolean
}) {
  const msg = useWayBackHere(stored)
  const showScience = useMew((s) => s.settings.showScience)
  const showReasoning = useMew((s) => s.settings.showReasoning)
  const nudgeAction = useMew((s) => s.nudgeAction)
  /* task 92: what a nudge card is about, for its actions' names. A string, so
     a store change re-renders the row only when the subject changes */
  const subject = useMew((s) =>
    msg.role === 'nudge' && (msg.actions?.length ?? 0) > 0
      ? nudgeSubject(msg, s.blocks, s.captures, dayKey(new Date(s.nowMs)))
      : ''
  )

  /* every line is its own article so a reader can walk message-to-message; the
     label carries who said it and when, which the terminal `you ❯` / timestamps
     only show visually. */
  const time = fmtTime(minOfDay(new Date(msg.ts)))
  const articleLabel = `message from ${ROLE_WORD[msg.role]} at ${time}`

  if (msg.role === 'tool') {
    /* the activity card (#282): a compact receipt of one executor step. The
       shimmer is CSS-only and runs ONLY while `running` (reduced motion turns
       it off in the stylesheet) — settling swaps the text once (✓ / a quiet
       MEW-voiced line), so the polite log announces one settle, never a
       per-shimmer churn. The label names the action and its state for AT. */
    const t = msg.tool
    const verb = t?.verb ?? 'working on it'
    const state = t?.state ?? 'done'
    const running = state === 'running'
    const quiet =
      state === 'error'
        ? (t?.note ?? TOOL_ERROR_NOTE)
        : state === 'interrupted'
          ? (t?.note ?? TOOL_INTERRUPTED_NOTE)
          : null
    return (
      <div
        className="tool-card"
        data-msg={msg.id}
        role="article"
        aria-label={`mew action — ${verb}, ${state}`}
      >
        {state === 'done' ? <span className="ok">✓ </span> : <span className="tool-glyph">▸ </span>}
        <span className={running ? 'tool-run' : undefined}>
          {verb}
          {t?.target ? ` — ${t.target}` : ''}
          {running ? '…' : ''}
        </span>
        {quiet && <span className="cm tool-note"># {quiet}</span>}
      </div>
    )
  }

  if (msg.role === 'user') {
    return (
      <div data-msg={msg.id} role="article" aria-label={articleLabel}>
        <span className="p-you">you</span> <span className="p-arr">❯</span>{' '}
        <b style={{ whiteSpace: 'pre-wrap' }}>{msg.body}</b>
      </div>
    )
  }

  if (msg.role === 'mew') {
    const isMew = /^that's a mew/i.test(msg.body)
    const isOk = /^(done|moved|held|released|kept|placed|started|right-sized) —/i.test(msg.body)
    const isAside = msg.body.startsWith('(')
    return (
      <div
        data-msg={msg.id}
        role="article"
        aria-label={articleLabel}
        className={isAside ? 'cm' : ''}
      >
        <span className="p-mew">mew</span> <span className="p-arr">❯</span>{' '}
        {isMew && <span className="mw">★ </span>}
        {isOk && <span className="ok">✓ </span>}
        <Markdown source={msg.body} linkable={msg.linkable} plain={msg.plain} />
        {/* the pre-tool reasoning snapshot — collapsed by default so the reply
            stays clean; open it to see what the model planned before it acted
            (#166). Native <details>: real DOM, React-escaped, no markup smuggled. */}
        {showReasoning && msg.reasoning && (
          <details className="reasoning">
            <summary>planned before acting</summary>
            <div className="reasoning-body">{msg.reasoning}</div>
          </details>
        )}
        {msg.observation && (
          <div className="cm" style={{ paddingLeft: 34 }}>
            # {msg.observation}
          </div>
        )}
        {/* the pages or papers the reply drew on (PLANNER 4): one chip that
            opens in place into their list; closed, a reply stays a reply */}
        {(msg.sources?.length ?? 0) > 0 && <SourcesChip msgId={msg.id} sources={msg.sources!} />}
        {(msg.choices?.length ?? 0) > 0 && (
          <ChoiceChips msg={msg} superseded={superseded} thinking={thinking} />
        )}
        {(msg.scenarios?.length ?? 0) > 0 && (
          <Suspense fallback={null}>
            <ScenarioCards msg={msg} superseded={superseded} thinking={thinking} />
          </Suspense>
        )}
      </div>
    )
  }

  /* nudge — a steel card in the stream */
  return (
    <div
      className="tui-nudge"
      data-msg={msg.id}
      role="article"
      aria-label={articleLabel}
      style={{ margin: '6px 0' }}
    >
      <div className="h">
        ▸ nudge/{msg.nudgeType} — {time}
      </div>
      <Markdown source={cardCase(msg.body)} />
      {/* the science line is for the eye (task 92): the log would read it with
          every nudge it announces */}
      {showScience && msg.footnote && (
        <div className="research" aria-hidden="true">
          # {cardCase(msg.footnote)}
        </div>
      )}
      {(msg.actions?.length ?? 0) > 0 && !msg.resolved && (
        <NudgeActions
          msg={msg}
          subject={subject}
          superseded={superseded}
          onAction={(id) => nudgeAction(msg.id, id)}
        />
      )}
      {msg.resolved && <div className="ok">✓ {cardCase(msg.resolved)}</div>}
      {/* task 296 (review M1): on the desktop with no live token, the
          calendar cleanup card's "sign in and remove" (or "try again") opens
          the system browser for Google's sign-in; the card offers that
          sign-in's link while its tap's work runs */}
      {msg.actions?.some((a) => a.id === 'retry-disconnect') && (
        <SignInLinkChip host={GOOGLE_SIGN_IN} door={msg.id} />
      )}
    </div>
  )
})

/* A nudge's actions. VIEW 5: hover or focus on one shows the day it would
   make, while the nudge is unresolved (a resolved one renders none). Task 92:
   each name carries the card's subject, and a card a newer card asks again
   keeps its words with its actions inert, so it shows no day either. */
function NudgeActions({
  msg,
  subject,
  superseded,
  onAction,
}: {
  msg: ChatMessage
  subject: string
  superseded: boolean
  onAction: (id: string) => void
}) {
  const live = !msg.resolved && !superseded
  useClearSpentPreviews(
    msg.actions!.map((a) => optionKey(msg.id, a.id)),
    live
  )
  return (
    <div className="tui-acts">
      {msg.actions!.map((a) => (
        <button
          key={a.id}
          type="button"
          className={'tui-btn' + (a.kind === 'primary' ? ' pri' : '')}
          aria-label={`${cardCase(a.label)}: ${subject}${superseded ? ', asked again below' : ''}`}
          disabled={superseded}
          {...optionPreviewHandlers(optionKey(msg.id, a.id), live ? a.preview : undefined)}
          onClick={(e) => {
            const tapped = e.currentTarget
            clearOptionPreview(optionKey(msg.id, a.id))
            onAction(a.id)
            /* the answered card drops its taps: focus goes to the input */
            focusAfterTap(tapped)
          }}
        >
          {cardCase(a.label)}
        </button>
      ))}
    </div>
  )
}

/** Where a jump puts the view: a row that fits sits in the middle, a taller one
    shows from its first line. Measured from the row's place in the log, not from
    where it is drawn: a row that has just landed still enters 6 px low, and a
    jump read from that would leave its first line 6 px above the view (SEC 3, B2). */
function jumpTop(row: HTMLElement, view: HTMLElement): number {
  let entering = 0
  for (let n: HTMLElement | null = row; n && n !== view; n = n.parentElement) {
    const t = getComputedStyle(n).transform
    if (t && t !== 'none') entering += new DOMMatrixReadOnly(t).m42
  }
  const box = row.getBoundingClientRect()
  const top = view.scrollTop + box.top - view.getBoundingClientRect().top - entering
  return box.height > view.clientHeight ? top : top - (view.clientHeight - box.height) / 2
}

/* SEC 3 (T1): what a taken offer line shows when its change was not made */
const OFFER_RESULT = { asked: 'asked below', unchanged: 'stays as it is' } as const

/* Clickable option chips under a mew question or offer (#254 · offer_choices).
   The shared chip primitive (#68) keeps them real, keyboard-focusable buttons
   with the tokens focus ring; they ride the message row itself so they announce
   politely in the log's aria-live flow and survive windowing (#250 — the row
   carries them wherever the window puts it). Inert (native disabled) after a
   pick, once any newer user message lands, or while a turn is mewing — a chip
   never looks tappable while pickChoice would swallow the click (the composer,
   by contrast, never locks: #280 queues a mid-turn send instead). Rendering is
   a pure function of props (the SSR-testable seam the window suite uses),
   while the store's pickChoice re-derives the same liveness from the live
   chat, so a stale click can never act. The picked chip keeps a ✓, except an
   offer line whose change was not made, which says what happened (SEC 3, T1). */
function ChoiceChips({
  msg,
  superseded,
  thinking,
}: {
  msg: ChatMessage
  superseded: boolean
  thinking: boolean
}) {
  const pickChoice = useMew((s) => s.pickChoice)
  const active = !superseded && !thinking && !choicePicked(msg)
  /* VIEW 5: hover or focus shows the day the pick would make */
  useClearSpentPreviews(
    msg.choices!.map((c) => optionKey(msg.id, c.id)),
    active
  )
  /* SEC 3 (B2): the changes a searched turn offers, each on its own line with
     its own "do it"; the line is plain text, so a link in it stays words */
  const lines = msg.choices!.filter((c) => c.side && c.appliesTool)
  const chip = (c: ChatChoice) => {
    const said = c.side && c.appliesTool ? `${c.label}: ${c.appliesTool.line}` : c.label
    /* T1: a taken line whose change was not made says what happened, not ✓ */
    const result = c.picked && c.result ? OFFER_RESULT[c.result] : null
    return (
      <Button
        key={c.id}
        variant="chip"
        size="sm"
        disabled={!active || (!!c.appliesTool && !!c.picked)}
        aria-label={
          result ? `${said} — ${result}` : c.picked ? `${said} — picked` : `choose ${said}`
        }
        {...optionPreviewHandlers(optionKey(msg.id, c.id), active ? c.preview : undefined)}
        /* a following tab lets a way back's tap through (task 77) */
        data-takes-seat={takesSeat(c.id) || undefined}
        onClick={() => {
          clearOptionPreview(optionKey(msg.id, c.id))
          const picked = pickChoice(msg.id, c.id)
          if (c.appliesTool || c.id.startsWith('offer-')) void picked.then(focusAfterOffer)
          else if (c.lasting) void picked.then(focusAfterWayBack)
          else focusIfLost()
        }}
      >
        {result ?? (
          <>
            {c.picked && <span className="ok">✓ </span>}
            {c.label.toLowerCase()}
          </>
        )}
      </Button>
    )
  }
  return (
    <div className="chip-choices" role="group" aria-label="choices">
      {lines.length > 0 && (
        <ol className="offer-lines">
          {lines.map((c) => (
            <li key={c.id}>
              <span>{c.appliesTool!.line}</span> {chip(c)}
            </li>
          ))}
        </ol>
      )}
      {msg.choices!.filter((c) => !lines.includes(c)).map(chip)}
    </div>
  )
}

/** SEC 3 (B5, B7): after an offer's tap, by mouse or Enter, focus returns to
    the chat input. A tap the reload line answered (the newest of MEW's lines
    and that line, other nudges aside) goes to its reload button, which keeps
    that line in view. */
function focusAfterOffer() {
  if (typeof document === 'undefined') return
  requestAnimationFrame(() => {
    const said = useMew
      .getState()
      .chat.findLast((m) => m.role === 'mew' || m.nudgeType === 'reload')
    const reload =
      said?.nudgeType === 'reload'
        ? document.querySelector<HTMLButtonElement>(
            `[data-msg="${CSS.escape(said.id)}"] .tui-acts button`
          )
        : null
    ;(reload ?? document.querySelector<HTMLTextAreaElement>('.prompt-card textarea'))?.focus()
  })
}

/** MEMORY S6b: after a way back acts, focus goes to what MEW offers next:
    the newest line's chip, or the composer when that line offers none. The
    chip that was tapped may be gone with the chat it lived in, and focus
    never falls to the page itself. */
function focusAfterWayBack() {
  if (typeof document === 'undefined') return
  requestAnimationFrame(focusNext)
}

/** Task 105 round 1: a tapped chip goes inert with its whole row, which
    drops focus to the page (the way-back chip, "just today", "put it
    back", by mouse or by Enter). Once the tap has landed, focus that fell
    goes where a way back sends it; focus the owner has moved on is left
    where it is. */
function focusIfLost() {
  if (typeof document === 'undefined') return
  requestAnimationFrame(() => {
    const at = document.activeElement
    const lost = !at || at === document.body || (at instanceof HTMLButtonElement && at.disabled)
    if (lost) focusNext()
  })
}

/** The newest line's chip, or the composer when that line offers none. */
function focusNext() {
  const last = useMew.getState().chat.at(-1)
  const chip = last?.choices?.length
    ? document.querySelector<HTMLButtonElement>(
        `[data-msg="${CSS.escape(last.id)}"] .chip-choices button:not([disabled])`
      )
    : null
  ;(chip ?? document.querySelector<HTMLTextAreaElement>('.prompt-card textarea'))?.focus()
}

/** The sources under a reply: one tinted chip, "sources · 5", closed by
    default. Enter or Space on it opens the list in place; Escape, on the chip
    or on a link inside, closes it and hands focus back to the chip (and goes
    no further, so a folded chat column stays open). */
function SourcesChip({ msgId, sources }: { msgId: string; sources: readonly SourceRef[] }) {
  const [open, setOpen] = useState(false)
  const chipRef = useRef<HTMLButtonElement>(null)
  const rows = useMemo(() => sourceRows(sources), [sources])
  const listId = `sources-${msgId}`
  return (
    <div
      className="sources"
      onKeyDown={(e) => {
        if (sourcesKey(e.key, open) !== 'close') return
        /* this Escape is the list's alone, as the composer's is its own */
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        chipRef.current?.focus()
      }}
    >
      <button
        ref={chipRef}
        type="button"
        className="src-chip"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={sourcesName(rows.length, rows.filter((row) => row.href).length)}
        onClick={() => setOpen((was) => !was)}
      >
        {sourcesLabel(rows.length)}
        <span className="src-caret" aria-hidden="true">
          {open ? '▴' : '▾'}
        </span>
      </button>
      {open && <SourcesList id={listId} rows={rows} />}
    </div>
  )
}

/** The open list: per page its title (the link, for a web address only), its
    site (with its path when there is no preview) and its preview line when the
    search returned one. */
export function SourcesList({ id, rows }: { id: string; rows: readonly SourceRow[] }) {
  /* task 312: on the desktop a title's tap hands its page to the system
     browser, so each web row carries a copy of that address, always shown */
  const desktop = isTauri()
  return (
    <ul id={id} className="src-list">
      {rows.map((row) => {
        const opens = desktop && row.href ? browserUrl(row.href) : null
        return (
          <li key={row.key} className={opens ? 'src-row has-copy' : 'src-row'}>
            {row.href ? (
              <a
                className="md-link src-title"
                href={row.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {row.title}
              </a>
            ) : (
              <span className="src-title">{row.title}</span>
            )}
            {row.site && (
              <span className="src-site">{row.path ? `${row.site} › ${row.path}` : row.site}</span>
            )}
            {row.preview && <span className="src-preview">{row.preview}</span>}
            {opens && <CopyLinkChip url={opens} what={row.title} look="row" />}
          </li>
        )
      })}
    </ul>
  )
}

/** Middle-ellipsis for the queued row: both the head and the tail of a long
    parked thought stay readable. Display-only — the store keeps the full text
    and cancel restores it intact. */
function midTruncate(s: string, max = 96): string {
  if (s.length <= max) return s
  const head = Math.ceil((max - 1) / 2)
  return `${s.slice(0, head)}…${s.slice(s.length - (max - 1 - head))}`
}

/** The parked message (#280), rendered above the hints: `queued ❯ <text>` plus
    its cancel chip. role=status announces the queue politely, one region —
    the assertive TurnAnnouncer stays turn-scoped and never speaks for it.
    Pure props (the SSR-testable seam LogLine uses): the store snapshot doesn't
    reflect setState under server rendering, but a prop always does. */
export function QueuedRow({ text, onCancel }: { text: string; onCancel: () => void }) {
  return (
    <div className="prompt-queued" role="status">
      <span className="q-label">queued</span> <span className="p-arr">❯</span>
      <span className="q-text">{midTruncate(text)}</span>
      <Button variant="chip" size="sm" onClick={onCancel} aria-label="cancel queued message">
        cancel
      </Button>
    </div>
  )
}

/** The kill switch while a turn runs; Esc does the same (#117). With a message
    queued it reads `stop & send` — stopping already sends the parked message
    via the settle drain (#280), so the accessible name follows the visible
    label. Pure props for the same SSR-pin reason as QueuedRow. */
export function StopButton({ queued, onStop }: { queued: boolean; onStop: () => void }) {
  return (
    <Button variant="chip" size="sm" onClick={onStop} aria-label={queued ? 'stop & send' : 'stop'}>
      {queued ? '■ stop & send' : '■ stop'}
    </Button>
  )
}

function Prompt({ inputRef }: { inputRef: React.RefObject<HTMLTextAreaElement | null> }) {
  /* one submit path (#280): the store's send() decides by turn phase — idle
     speaks, mid-turn queues — so the composer never locks or branches */
  const send = useMew((s) => s.send)
  const stopSpeaking = useMew((s) => s.stopSpeaking)
  const cancelQueuedSpeak = useMew((s) => s.cancelQueuedSpeak)
  const thinking = useMew((s) => s.thinking)
  const queued = useMew((s) => s.queuedSpeak)
  /* draft lives in the store so a Focus/Week/Settings switch doesn't drop it */
  const text = useMew((s) => s.promptDraft)
  const setText = useMew((s) => s.setPromptDraft)
  /* mid-composition (IME / dead keys): Enter is committing a character, not
     sending — never submit while a composition is open. */
  const composing = useRef(false)

  /* auto-grow: the box follows the content up to ~6 comfortable rows, then
     scrolls internally — multi-line asks (and pastes) stop fighting a
     single-line slit. Runs after every value change, paste included. A
     composer mounted folded (the chat column below 860 px) measures nothing:
     it keeps its one-row height instead of a 0 px slit. */
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    if (el.scrollHeight) el.style.height = `${Math.min(el.scrollHeight, 150)}px`
  }, [text, inputRef])

  const submit = () => {
    if (!text.trim()) return // Enter on an empty draft still no-ops
    send(text) // send() consumes the draft (clears it) on both phases
  }

  /* the composer's "turn is live" gate (#117/#280): thinking (pre-token), or a
     message still queued — queued implies the turn hasn't settled, even after
     the first streamed token flips `thinking` off. Esc and the ■ stop
     affordance MUST share it: the keyboard twin is never dead while its
     button shows. */
  const turnLive = thinking || queued != null

  return (
    <div className="prompt-card" onClick={() => inputRef.current?.focus()}>
      <div className="prompt-row">
        <span className="p-you">you</span> <span className="p-arr">❯</span>
        <textarea
          ref={inputRef}
          value={text}
          rows={1}
          onChange={(e) => setText(e.target.value)}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={() => (composing.current = false)}
          onKeyDown={(e) => {
            /* Enter sends; Shift+Enter keeps the newline. `isComposing` (plus
               our own ref, for engines that fire keydown before the flag) guards
               the IME path so committing a glyph never fires the turn. */
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              !composing.current
            ) {
              e.preventDefault()
              submit()
            }
            /* Esc while a turn is live stops it — the keyboard twin of the ■
               button (#117); with a message queued that is stop & send, same
               as the button (the settle drain does the send, #280) */
            if (e.key === 'Escape' && turnLive) {
              e.preventDefault()
              stopSpeaking()
            }
          }}
          id={CHAT_INPUT_ID}
          aria-label="compose message to MEW"
          aria-describedby={PROMPT_HINTS_ID}
          placeholder="talk to MEW…"
        />
      </div>
      {queued != null && <QueuedRow text={queued} onCancel={cancelQueuedSpeak} />}
      <LinkNoteSlot place="chat" />
      <div className="prompt-hints" id={PROMPT_HINTS_ID}>
        <span className="hint">
          <span className="k">shift+↵</span> newline
        </span>
        <span className="hint dim">"block thursday morning for the deck"</span>
        <span className="spacer" />
        {turnLive ? (
          <span className="mewing-row">
            <span className="hint mewing">mewing…</span>
            <StopButton queued={queued != null} onStop={stopSpeaking} />
          </span>
        ) : (
          <button
            type="button"
            className="send"
            disabled={!text.trim()}
            onClick={(e) => {
              e.stopPropagation()
              submit()
            }}
            aria-label="send"
          >
            ↵ send
          </button>
        )}
      </div>
    </div>
  )
}
