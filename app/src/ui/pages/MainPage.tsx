/* The main page — left stage (Focus ⇄ Week) + the persistent right column
   (companion stage above the session). SurfaceMain in the handoff. */

import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useMew } from '../../state/store'
import { FocusView } from '../focus/FocusView'
import { CompanionStage } from '../components/CompanionStage'
import { SessionLog } from '../components/SessionLog'
import { CHAT_INPUT_ID } from '../components/chatInputId'
import { landFocus } from '../components/focusAfterTap'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { Button, Segc } from '../primitives'
import { CommandPaletteHost } from '../components/CommandPaletteHost'
import { firstUse, NOT_LOADED } from '../../state/firstUse'
import { reloadMew } from '../../state/reloadMew'
import { writesSettled } from '../../state/pendingWrites'
import { useFirstUse } from '../useFirstUse'
import { startWeekAtIdle, useWeekStage } from './weekStage'
import { useStageWidth, WEEK_FOLD_LINE, WEEK_ROOM_LINE, weekHasRoom } from './weekRoom'
import { chatToggleLabel, latestTs, ownerLastSpoke, unseenMewTurns } from './chatFold'

/* First-run onboarding is lazy (#340): the tour + guided steps (and their
   key-probe field) are first-run-only, gated below by hasSeenOnboarding, so the
   import only pays on a fresh profile. On the common returning-user path the
   modal never mounts, so the split never triggers a fetch or a fallback flash —
   the null fallback only ever shows for the frame before the fresh-profile
   modal itself paints. */
const OnboardingModal = lazy(() =>
  import('../components/OnboardingModal').then((m) => ({ default: m.OnboardingModal }))
)

/* The weekly review (#346) loads on first open (PERF 1): it renders nothing
   until openWeeklyReview flips it on. One that can't load closes, and MEW says
   in one line that a reload brings it, with a chip that saves first and
   reloads (lazy-load rule 7). */
const review = firstUse(() => import('../components/WeeklyReview'), 'WeeklyReviewFromStore')

function reviewMissing() {
  const s = useMew.getState()
  s.closeWeeklyReview()
  s.noteNotLoaded(NOT_LOADED.review)
}

function WeeklyReviewHost() {
  const open = useMew((s) => s.weeklyReviewOpen)
  const mod = useFirstUse(review, open, reviewMissing)
  if (!open || !mod) return null
  return <mod.WeeklyReviewFromStore />
}

export function MainPage() {
  const view = useMew((s) => s.view)
  const setView = useMew((s) => s.setView)
  const setPage = useMew((s) => s.setPage)
  /* the waiting-inbox count (#348) — open captures hold no time; the badge is a
     quiet count, never a red-dot alarm (positive voice). */
  const inboxCount = useMew((s) =>
    s.captures.reduce((n, c) => (c.status === 'open' ? n + 1 : n), 0)
  )
  /* post-hydration first-run tour — App renders MainPage only once hydrated, so
     this flag is already the persisted value, not the default. Its own error
     boundary so a tour render fault never blocks the week behind it. */
  const showOnboarding = useMew((s) => !s.settings.hasSeenOnboarding)
  const [chatOpen, setChatOpen] = useState(false)
  /* the folded chat's count: MEW turns since the chat was last open, or since
     the owner's own last turn before it was ever opened (chatFold.ts) */
  const [seenAt, setSeenAt] = useState<number | null>(null)
  const unseen = useMew((s) => unseenMewTurns(s.chat, seenAt ?? ownerLastSpoke(s.chat)))
  const toggle = chatToggleLabel(chatOpen, unseen)
  const toggleChat = () => {
    setSeenAt(latestTs(useMew.getState().chat))
    setChatOpen((open) => !open)
  }
  const toggleRef = useRef<HTMLButtonElement>(null)
  /* task 92: the first Tab stop goes to the chat input, the page's most used
     control and otherwise its last stop. Where the chat is folded (under
     860 px, or in the Week under 1236 px), the link opens it first and
     focuses the input once it shows. */
  const toChat = (event: React.MouseEvent) => {
    event.preventDefault()
    const focusInput = () => document.getElementById(CHAT_INPUT_ID)?.focus()
    if (!chatOpen && toggleRef.current?.offsetParent) {
      toggleChat()
      requestAnimationFrame(focusInput)
    } else focusInput()
  }
  /* the Week's columns (weekStage.ts): asked for once the first paint is up */
  useEffect(() => startWeekAtIdle(), [])
  const week = useWeekStage(view)
  /* tasks 69 and 294: a stage too narrow for the Week shows its line in the
     Week's place (weekRoom.ts); the width is read again before paint when the
     Week folds the chat or the chat opens, so no frame draws the old width */
  const stageRef = useRef<HTMLElement>(null)
  const stageW = useStageWidth(stageRef, `${!!week.Week} ${chatOpen}`)
  const weekCramped = !!week.Week && stageW !== null && !weekHasRoom(stageW)
  /* task 294: the page's width is the folded stage's (one column, no gap), so
     with the chat opened over a Week it says whether closing the chat gives
     the Week its room back: the line then says that, and its tap closes the
     chat; "a wider window" is said only where even the fold has no room */
  const pageRef = useRef<HTMLDivElement>(null)
  const pageW = useStageWidth(pageRef)
  const foldGives = weekCramped && chatOpen && pageW !== null && weekHasRoom(pageW)
  /* task 294: what MEW says while the chat column is on screen (its toggle
     hidden: beside Focus, or beside a Week with room) is seen, so a fold (the
     Week's, or under 860 px) counts from the moment the chat left the screen.
     A chat the owner opened in a fold closes when the fold ends (the toggle
     off screen), so the next fold starts folded and the Week whole. Round 2:
     a jump to a chat message (the Week's "nudge in chat", a nudge's notice,
     the palette's chat hit) opens a folded chat, as the skip link does; the
     log keeps the jump until the chat shows (SessionLog.tsx) */
  const chatLen = useMew((s) => s.chat.length)
  const jump = useMew((s) => s.scrollToMsgId)
  useEffect(() => {
    const folded = !!toggleRef.current?.offsetParent
    if (folded && (chatOpen || !jump)) return
    /* round 4: the toggle left the screen with the chat it opened, which
       now shows beside: focus lost with the toggle lands on the composer */
    if (!folded && chatOpen) landFocus(() => document.getElementById(CHAT_INPUT_ID))
    setSeenAt(latestTs(useMew.getState().chat))
    setChatOpen(folded)
  }, [chatLen, stageW, view, jump, chatOpen])
  /* Escape in the opened (folded) chat closes it and hands focus back to the
     toggle; an Escape the composer used (stopping a turn) is its own */
  const onChatKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !chatOpen) return
    if (!toggleRef.current?.offsetParent) return // wide: the column is not folded
    event.preventDefault()
    toggleChat()
    toggleRef.current.focus()
  }

  return (
    <div
      ref={pageRef}
      className={`main-page${chatOpen ? ' chat-open' : ''}${week.Week ? ' week-view' : ''}`}
    >
      <a className="skip-link" href={`#${CHAT_INPUT_ID}`} onClick={toChat}>
        to chat
      </a>
      {showOnboarding && (
        <ErrorBoundary label="the tour">
          <Suspense fallback={null}>
            <OnboardingModal />
          </Suspense>
        </ErrorBoundary>
      )}
      <main
        ref={stageRef}
        className={
          'left-stage' + (week.Week ? ' week-stage' : '') + (weekCramped ? ' week-cramped' : '')
        }
      >
        <div style={{ position: 'absolute', top: 20, left: 28, zIndex: 10 }}>
          {/* crisp wordmark — the GlitchText canvas mangled "MEW" at bold weight
              (autoFit + scatter in an 88px box); brand text renders clean */}
          <span className="disp brand" aria-label="MEW">
            MEW
          </span>
        </div>
        {/* the Focus/Week switch and the page links share one row where it
            fits (.stage-nav, components.css): one control tall, clear of the
            week's centred ‹ this week › control. Left to right, top to bottom
            is also the Tab order: switch, inbox, settings. */}
        <nav className="stage-nav" aria-label="views and pages">
          {/* looking is not writing: a following tab switches it too (task 77) */}
          <span data-reads style={{ display: 'contents' }}>
            <Segc
              look="nav"
              label="View"
              options={[
                { id: 'focus', label: 'Focus' },
                { id: 'week', label: 'Week' },
              ]}
              value={view}
              onChange={(id) => setView(id === 'week' ? 'week' : 'focus')}
            />
          </span>
          <span style={{ display: 'flex', gap: 14, alignItems: 'baseline' }}>
            <button
              type="button"
              className="navlink"
              data-nav="inbox"
              onClick={() => setPage('inbox')}
            >
              inbox{inboxCount > 0 ? ` · ${inboxCount}` : ''}
            </button>
            <button
              type="button"
              className="navlink"
              data-nav="settings"
              onClick={() => setPage('settings')}
            >
              settings
            </button>
            {/* where the chat folds (under 860 px, or in the Week under
                1236 px): the folded chat column's toggle */}
            <button
              type="button"
              ref={toggleRef}
              className="navlink main-chat-toggle"
              aria-expanded={chatOpen}
              aria-controls="main-chat"
              aria-label={toggle.label}
              onClick={toggleChat}
            >
              {toggle.text}
            </button>
          </span>
        </nav>
        {/* the stage (Focus dial / Week grid) is the heaviest render — canvas,
            geometry, motion. Contain a crash here so the session stays usable. */}
        {/* the Focus view names itself (its dial's heading); the Week has no visible title */}
        {week.Week && !weekCramped && <h2 className="sr-only">Your week</h2>}
        {/* task 294: a stage with no room for the Week shows its line alone.
            The Week stays mounted under it, hidden, so the block the owner
            chose is still chosen when the room comes back (components.css) */}
        <ErrorBoundary label="the stage">
          {week.Week ? (
            <div className="week-slot" hidden={weekCramped}>
              <week.Week />
            </div>
          ) : (
            <FocusView />
          )}
        </ErrorBoundary>
        {/* a Week that could not load says so here, where the owner asked
            for it; the live region stays mounted so the line is read. A stage
            too narrow for the Week shows the room line in its place, with the
            tap that opens Focus (components.css, tasks 69 and 294) */}
        <div role="status" className="stage-reload">
          {week.missing && (
            <div data-week-reload className="stage-reload-line">
              <span>{NOT_LOADED.week}</span>
              <Button variant="ghost" size="sm" onClick={() => void reloadMew(writesSettled)}>
                reload MEW
              </Button>
            </div>
          )}
          {weekCramped && (
            <div data-week-room className="stage-reload-line">
              <span>{foldGives ? WEEK_FOLD_LINE : WEEK_ROOM_LINE}</span>
              {/* looking is not writing: a following tab takes it too. Where
                  closing the chat gives the Week back, the tap closes it (the
                  fold's toggle, in the line) and focus goes to the toggle */}
              <span data-reads style={{ display: 'contents' }}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    /* round 4: the tap leaves with the Week; focus lands on
                       the Focus view's first stop */
                    if (!foldGives) {
                      setView('focus')
                      return landFocus(() =>
                        stageRef.current?.querySelector<HTMLElement>('.focus-view button')
                      )
                    }
                    toggleChat()
                    toggleRef.current?.focus()
                  }}
                >
                  {foldGives ? 'close chat' : 'Focus view'}
                </Button>
              </span>
            </div>
          )}
        </div>
      </main>
      <section
        id="main-chat"
        className="right-col"
        aria-labelledby="main-chat-heading"
        onKeyDown={onChatKeyDown}
      >
        <h2 id="main-chat-heading" className="sr-only">
          Chat with MEW
        </h2>
        <CompanionStage />
        {/* the chat is the other independent panel — its own boundary so a bad
            message render never takes the stage down with it */}
        <ErrorBoundary label="the session">
          <SessionLog open={chatOpen} />
        </ErrorBoundary>
      </section>
      {/* power-user surface (#169/#170/#171): one Cmd/Ctrl-K overlay hosting
          search + quick-capture. The host owns the hotkeys and renders nothing
          until opened; the palette itself loads on first open. */}
      <CommandPaletteHost />
      {/* weekly review (#346): a calm end-of-week overlay. Mounted once, renders
          nothing until openWeeklyReview flips it on (the offer chip, the command
          palette, or a dev seam). Its own boundary so a render fault never takes
          the week down. */}
      <ErrorBoundary label="the weekly review">
        <WeeklyReviewHost />
      </ErrorBoundary>
    </div>
  )
}
