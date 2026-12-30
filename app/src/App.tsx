import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { LazyMotion } from 'motion/react'
import { useMew } from './state/store'
import { firstUse } from './state/firstUse'
import { MainPage } from './ui/pages/MainPage'
import { ErrorBoundary } from './ui/components/ErrorBoundary'
import { Button } from './ui/primitives'
import { OpenFailed } from './ui/components/OpenFailed'
import Preloader from './ui/react-bits/preloader'
import { curtainLifted, loadMotionFeaturesAfterCurtain } from './ui/motion/lazyFeatures'

/* A following tab's line and the handlers that keep its pages read-only
   (task 77) load when a tab first follows: most tabs never do. Until they
   are in, the pages are inert; if they cannot load, the pages stay inert
   and a plain line keeps the one tap that matters, and the next tap or the
   tab coming to the front asks for them again (under a fresh address, as
   an engine may keep a failed import: firstUse). */
type FollowerUi = typeof import('./ui/components/followerUi')
const followerUiChunk = firstUse(() => import('./ui/components/followerUi'), 'FollowerLine')
function FollowerFallback() {
  const takeOverHere = useMew((s) => s.takeOverHere)
  return (
    <div className="follower-line" role="status">
      <span>MEW is open in another tab, so this one shows your week as it is.</span>
      <Button variant="chip" size="sm" onClick={() => void takeOverHere()}>
        use MEW here
      </Button>
    </div>
  )
}

/* Settings is a first-paint-optional route (#340): the app always lands on the
   week, and Settings — the heaviest single surface, and the eager home of the
   key-probe/setup flow — only renders when the user navigates to it. Splitting
   it here (at the import site, not inside the page) keeps it out of the entry
   chunk without touching the page's internals. The chunk is local + small, so
   the null fallback is a near-instant no-op, never a flash on the common week
   path (Settings never mounts there); its own ErrorBoundary still wraps it. */
const SettingsPage = lazy(() =>
  import('./ui/pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
)

/* The quick-capture inbox (#348) is its own surface, split at the import site
   like Settings so it stays out of the entry chunk — the app always lands on
   the week, and the inbox mounts only when navigated to. */
const InboxPage = lazy(() => import('./ui/pages/InboxPage').then((m) => ({ default: m.InboxPage })))

/* Task 235: the theme a start paints before the stored settings are in.
   public/boot-theme.js reads the owner's choice before the first paint, from
   the key below, and marks <html> boot-white; the root (and the boot curtain
   inside it) takes the theme from that mark until the store has loaded. Once
   it has, the choice is kept under the key: 'white' or 'carbon', nothing
   else, so a backup and the copy on disk need none of it. */
const THEME_KEY = 'mew-theme'
const bootTheme = (): 'carbon' | 'white' =>
  document.documentElement.classList.contains('boot-white') ? 'white' : 'carbon'

/* 5s keeps liveNow's current/next flips feeling immediate; the dial's own
   1s clock handles the countdown, and sync/nudges self-throttle by time. */
const TICK_MS = 5_000

export default function App() {
  const hydrated = useMew((s) => s.hydrated)
  const openFailed = useMew((s) => s.openFailed)
  const page = useMew((s) => s.page)
  const pet = useMew((s) => s.settings.pet)
  const storedTheme = useMew((s) => s.settings.themeMode)
  const themeMode = hydrated ? storedTheme : bootTheme()
  const uiFont = useMew((s) => s.settings.uiFont)
  const startProfile = useMew((s) => s.startProfile)
  const hydrate = useMew((s) => s.hydrate)
  const takeOverHere = useMew((s) => s.takeOverHere)
  const following = useMew((s) => s.writerSeat === 'follower')
  const [followerUi, setFollowerUi] = useState<FollowerUi | 'failed' | null>(null)
  useEffect(() => {
    if (following && followerUi === null)
      void followerUiChunk.load().then((m) => setFollowerUi(m ?? 'failed'))
  }, [following, followerUi])
  useEffect(() => {
    if (!following || followerUi !== 'failed') return
    /* the plain line stays while the chunk is asked for again, so the tap
       that asks still lands where it was aimed ("use MEW here") */
    const again = (e: Event) => {
      if (document.visibilityState !== 'visible') return
      /* a tap on the line itself is its own ("use MEW here"): the line it
         aims at stays as it is under the finger */
      if (e.target instanceof Element && e.target.closest('.follower-line')) return
      void followerUiChunk.load().then((m) => m && setFollowerUi(m))
    }
    window.addEventListener('pointerdown', again, true)
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.removeEventListener('pointerdown', again, true)
      window.removeEventListener('focus', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [following, followerUi])
  const followerReady = followerUi !== null && followerUi !== 'failed' ? followerUi : null
  const tick = useMew((s) => s.tick)
  const activity = useMew((s) => s.activity)
  const interruption = useMew((s) => s.interruption)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return // StrictMode double-mount guard
    started.current = true
    /* one writer per profile (task 77): hydrate as its writer, or follow */
    void startProfile()
  }, [startProfile])

  /* the clock — liveNow, drift, end-of-day and quiet-hour flushes all hang off this */
  useEffect(() => {
    const id = setInterval(tick, TICK_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick()
      else interruption() // leaving the tab mid-block counts as a self-interruption
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [tick, interruption])

  /* activity feeds drift detection (throttled) */
  useEffect(() => {
    let last = 0
    const onActive = () => {
      const now = Date.now()
      if (now - last > 5000) {
        last = now
        activity()
      }
    }
    window.addEventListener('pointermove', onActive)
    window.addEventListener('pointerdown', onActive)
    window.addEventListener('keydown', onActive)
    return () => {
      window.removeEventListener('pointermove', onActive)
      window.removeEventListener('pointerdown', onActive)
      window.removeEventListener('keydown', onActive)
    }
  }, [activity])

  /* the choice, kept for the next start's first frame (task 235) */
  useEffect(() => {
    if (!hydrated) return
    document.documentElement.classList.toggle('boot-white', themeMode === 'white')
    try {
      localStorage.setItem(THEME_KEY, themeMode)
    } catch {
      /* a storage that refuses: the next start paints carbon until its store loads */
    }
  }, [hydrated, themeMode])

  const rootClass = 'stl nx ns sys' + (themeMode === 'white' ? ' sys--light' : '')

  /* boot: the slide preloader covers hydration and the canvas warm-up, then
     wipes away — the app lives inside it as children (kept invisible until
     the wipe), so layout is already settled when the curtain moves */
  return (
    <div
      className={rootClass}
      data-pet={pet}
      data-uifont={uiFont}
      style={{ height: '100%', display: 'flex', flexDirection: 'column' }}
    >
      {/* PERF 5: Motion's animation features load after the first paint; until
          they land, what mounts renders its final state (ui/motion/lazyFeatures.ts).
          PERF 26: the boot curtain moves in CSS, and they load once it has lifted
          (its onLoadingComplete), after the first screen's largest paint */}
      <LazyMotion features={loadMotionFeaturesAfterCurtain}>
        {/* a following tab's line takes its own band above the pages, so it
            covers nothing they show (task 77) */}
        {hydrated &&
          following &&
          (followerReady ? (
            <followerReady.FollowerLine />
          ) : followerUi === 'failed' ? (
            <FollowerFallback />
          ) : null)}
        <Preloader
          className="min-h-0 flex-1"
          loading={!hydrated && !openFailed}
          position="fixed"
          duration={600}
          zIndex={300}
          bgColor="var(--bg)"
          loadingText="MEW"
          textClassName="!text-[var(--ink)] !font-mono !text-2xl !font-bold tracking-[0.28em]"
          respectReducedMotion
          ariaLabel="MEW loading"
          onLoadingComplete={curtainLifted}
        >
          {/* the copy on this device did not open: one line, one tap (M5). A
              tab that took the seat reads it again the seat's way (task 77, M1) */}
          {!hydrated && openFailed && (
            <OpenFailed
              onRetry={() => (useMew.getState().seatReadFailed ? takeOverHere() : hydrate())}
            />
          )}
          {hydrated && (
            <>
              <div className="sys-wash" />
              {/* outermost last-resort catch: a render error nothing else caught
                  still lands on a calm fallback, never a white screen */}
              <ErrorBoundary variant="full" label="mew">
                {/* a following tab shows the week and leaves it to the tab
                    that writes it: its pages scroll, and take no tap or key.
                    One element either way, so taking or losing the seat keeps
                    the pages mounted (and scrolled) */}
                <div
                  style={{ display: 'contents' }}
                  data-following={following || undefined}
                  {...(following ? (followerReady?.readOnly ?? { inert: true }) : {})}
                >
                  {page === 'week' ? (
                    <MainPage />
                  ) : page === 'inbox' ? (
                    <ErrorBoundary label="inbox">
                      <Suspense fallback={null}>
                        <InboxPage />
                      </Suspense>
                    </ErrorBoundary>
                  ) : (
                    <ErrorBoundary label="settings">
                      <Suspense fallback={null}>
                        <SettingsPage />
                      </Suspense>
                    </ErrorBoundary>
                  )}
                </div>
              </ErrorBoundary>
            </>
          )}
        </Preloader>
      </LazyMotion>
    </div>
  )
}
