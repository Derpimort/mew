/* The main page — left stage (Focus ⇄ Week) + the persistent right column
   (companion stage above the session). SurfaceMain in the handoff. */

import { lazy, Suspense } from 'react'
import { useMew } from '../../state/store'
import { FocusView } from '../focus/FocusView'
import { WeekColumns } from '../components/WeekColumns'
import { CompanionStage } from '../components/CompanionStage'
import { SessionLog } from '../components/SessionLog'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { CommandPaletteHost } from '../components/CommandPaletteHost'
import { firstUse, NOT_LOADED } from '../../state/firstUse'
import { useFirstUse } from '../useFirstUse'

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

  return (
    <div
      style={{ display: 'grid', gridTemplateColumns: '1fr 452px', height: '100%', minHeight: 0 }}
    >
      {showOnboarding && (
        <ErrorBoundary label="the tour">
          <Suspense fallback={null}>
            <OnboardingModal />
          </Suspense>
        </ErrorBoundary>
      )}
      <div className={'left-stage' + (view === 'week' ? ' week-stage' : '')}>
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
          <span className="seg2">
            <button
              type="button"
              className={view === 'focus' ? 'on' : ''}
              onClick={() => setView('focus')}
            >
              Focus
            </button>
            <button
              type="button"
              className={view === 'week' ? 'on' : ''}
              onClick={() => setView('week')}
            >
              Week
            </button>
          </span>
          <span style={{ display: 'flex', gap: 14, alignItems: 'baseline' }}>
            <button type="button" className="navlink" onClick={() => setPage('inbox')}>
              inbox{inboxCount > 0 ? ` · ${inboxCount}` : ''}
            </button>
            <button type="button" className="navlink" onClick={() => setPage('settings')}>
              settings
            </button>
          </span>
        </div>
        {/* the stage (Focus dial / Week grid) is the heaviest render — canvas,
            geometry, motion. Contain a crash here so the session stays usable. */}
        <ErrorBoundary label="the stage">
          {view === 'focus' ? <FocusView /> : <WeekColumns />}
        </ErrorBoundary>
      </div>
      <div className="right-col">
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
