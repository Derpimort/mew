/* The main page — left stage (Focus ⇄ Week) + the persistent right column
   (companion stage above the session). SurfaceMain in the handoff. */

import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useMew } from '../../state/store'
import { FocusView } from '../focus/FocusView'
import { CompanionStage } from '../components/CompanionStage'
import { SessionLog } from '../components/SessionLog'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { Button, Segc } from '../primitives'
import { CommandPaletteHost } from '../components/CommandPaletteHost'
import { firstUse, NOT_LOADED } from '../../state/firstUse'
import { reloadMew } from '../../state/reloadMew'
import { writesSettled } from '../../state/pendingWrites'
import { useFirstUse } from '../useFirstUse'
import { startWeekAtIdle, useWeekStage } from './weekStage'
import { useStageWidth, WEEK_ROOM_LINE, weekHasRoom } from './weekRoom'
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
  /* the Week's columns (weekStage.ts): asked for once the first paint is up */
  useEffect(() => startWeekAtIdle(), [])
  const week = useWeekStage(view)
  /* task 69: a Week on a stage narrower than it was laid out for says Focus
     fits, at the stage's foot (weekRoom.ts) */
  const stageRef = useRef<HTMLDivElement>(null)
  const stageW = useStageWidth(stageRef)
  const weekCramped = !!week.Week && stageW !== null && !weekHasRoom(stageW)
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
    <div className={`main-page${chatOpen ? ' chat-open' : ''}`}>
      {showOnboarding && (
        <ErrorBoundary label="the tour">
          <Suspense fallback={null}>
            <OnboardingModal />
          </Suspense>
        </ErrorBoundary>
      )}
      <div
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
        {/* the Focus/Week switch and the two page links share one row where it
            fits, so the overlay is one control tall and ends above the week's
            day headers (as a second row, the links sat over 'Sun sep 20' at
            1280x800). The row keeps clear of the week's centred ‹ this week ›
            control: half the stage, less that control's half-width (118px) and
            the overlay's 24px inset, with a small gap. A narrower window wraps
            the links under the switch, as before. Left to right, top to bottom
            is also the Tab order: switch, inbox, settings. */}
        <div
          className="stage-nav"
          style={{
            position: 'absolute',
            top: 20,
            right: 24,
            zIndex: 10,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
            alignItems: 'center',
            columnGap: 14,
            rowGap: 7,
            maxWidth: 'calc(50% - 150px)',
          }}
        >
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
            {/* under 860 px only: the folded chat column */}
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
        </div>
        {/* the stage (Focus dial / Week grid) is the heaviest render — canvas,
            geometry, motion. Contain a crash here so the session stays usable. */}
        <ErrorBoundary label="the stage">{week.Week ? <week.Week /> : <FocusView />}</ErrorBoundary>
        {/* a Week that could not load says so here, where the owner asked
            for it; the live region stays mounted so the line is read. In the
            Week, the room line rides after the week block, at the stage's
            visible foot, so it covers no row (components.css, task 69) */}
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
              <span>{WEEK_ROOM_LINE}</span>
              {/* looking is not writing: a following tab switches it too */}
              <span data-reads style={{ display: 'contents' }}>
                <Button variant="ghost" size="sm" onClick={() => setView('focus')}>
                  Focus view
                </Button>
              </span>
            </div>
          )}
        </div>
      </div>
      <div id="main-chat" className="right-col" onKeyDown={onChatKeyDown}>
        <CompanionStage />
        {/* the chat is the other independent panel — its own boundary so a bad
            message render never takes the stage down with it */}
        <ErrorBoundary label="the session">
          <SessionLog />
        </ErrorBoundary>
      </div>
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
