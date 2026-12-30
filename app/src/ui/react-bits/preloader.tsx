'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
/* the boot curtain joins its classes with clsx alone, so tailwind-merge (~26 KB)
   stays off the first-load path (#80 headroom): every class set MEW renders here
   is conflict-free, so a merge has nothing to resolve (pinned in
   __tests__/preloader-classes.test.tsx). The settings graph keeps `cn`. */
import { clsx as cn } from 'clsx'
/* PERF 26: the curtain moves in CSS, not Motion, so the first screen needs
   neither Motion's animation features nor AnimatePresence. The frames are
   the ones Motion drew (preloader.css; scripts/shoot-curtain.mjs reads them). */
import './preloader.css'

export interface PreloaderProps {
  /** Whether the preloader is active */
  loading: boolean

  /** Position type of the preloader container */
  position?: 'fixed' | 'absolute'

  /** How long the loading takes, as the text fade threshold reads it, in milliseconds */
  duration?: number

  /** Loading text, one letter at a time */
  loadingText?: string

  /** Callback once the curtain has left and is gone from the DOM */
  onLoadingComplete?: () => void

  /** Additional CSS classes */
  className?: string

  /** Z-index for the preloader */
  zIndex?: number

  /** Background color (overrides default) */
  bgColor?: string

  /** CSS classes for the loading text */
  textClassName?: string

  /** Content to show after loading */
  children?: React.ReactNode

  /** Respect prefers-reduced-motion: the curtain fades instead of wiping */
  respectReducedMotion?: boolean

  /** ARIA label for screen readers */
  ariaLabel?: string

  /** ARIA live region politeness */
  ariaLive?: 'polite' | 'assertive' | 'off'

  /** Progress (0-100) at which the text fades while still loading. Progress
      runs to 90 over `duration`, then at a tenth of the pace, and stops at 99. */
  textFadeThreshold?: number
}

/** the letters' fade before the curtain leaves, and its curve (Motion's) */
const TEXT_FADE_MS = 300
const EASE = 'cubic-bezier(0.65, 0, 0.35, 1)'

/** When the loading's progress reaches `threshold`, in ms from its start, or
    null when it never does. */
function textFadeAt(duration: number, threshold: number): number | null {
  if (threshold > 99) return null
  if (threshold <= 90) return (duration * Math.max(threshold, 0)) / 100
  return (duration * (90 + (threshold - 90) * 10)) / 100
}

const Preloader: React.FC<PreloaderProps> = ({
  loading,
  position = 'absolute',
  duration = 2500,
  loadingText = 'Loading',
  onLoadingComplete,
  className = '',
  zIndex = 50,
  bgColor,
  textClassName = '',
  children,
  respectReducedMotion = false,
  ariaLabel = 'Loading content',
  ariaLive = 'polite',
  textFadeThreshold = 99,
}) => {
  /* shown: it covers the app. leaving: it wipes (or fades) away over the app,
     which shows beneath it. gone: it is out of the DOM. */
  const [phase, setPhase] = useState<'shown' | 'leaving' | 'gone'>(loading ? 'shown' : 'gone')
  const [hideText, setHideText] = useState(false)
  /* a curtain that shows again after leaving is a new one: its letters enter anew */
  const [round, setRound] = useState(0)
  const [wasLoading, setWasLoading] = useState(loading)
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false)
  const letters = useRef<(HTMLSpanElement | null)[]>([])
  const panel = useRef<HTMLDivElement | null>(null)

  if (loading !== wasLoading) {
    setWasLoading(loading)
    if (loading) {
      if (phase !== 'shown') setRound(round + 1)
      setPhase('shown')
      setHideText(false)
    }
  }

  useEffect(() => {
    if (!respectReducedMotion) return
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    const handleChange = () => setPrefersReducedMotion(mediaQuery.matches)
    handleChange()
    mediaQuery.addEventListener('change', handleChange)
    return () => mediaQuery.removeEventListener('change', handleChange)
  }, [respectReducedMotion])

  /* a long load: the letters fade where the progress would reach the threshold */
  useEffect(() => {
    if (!loading) return
    const at = textFadeAt(duration, textFadeThreshold)
    if (at === null) return
    const timer = setTimeout(() => setHideText(true), at)
    return () => clearTimeout(timer)
  }, [loading, duration, textFadeThreshold, round])

  /* loaded: the letters fade on the next frame, and 300 ms later the curtain leaves */
  useEffect(() => {
    if (loading || phase !== 'shown') return
    const frame = requestAnimationFrame(() => setHideText(true))
    const timer = setTimeout(() => setPhase('leaving'), TEXT_FADE_MS)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [loading, phase])

  /* The letters fade from wherever their entrance is (Motion's way): from their
     computed values, over 300 ms, to faint and blurred, and they stay there. */
  useLayoutEffect(() => {
    if (!hideText) return
    for (const el of letters.current) {
      if (!el?.animate) continue
      const { opacity, filter } = getComputedStyle(el)
      el.animate(
        [
          { opacity, filter },
          { opacity: 0, filter: 'blur(10px)' },
        ],
        {
          duration: TEXT_FADE_MS,
          easing: EASE,
          fill: 'forwards',
        }
      )
    }
  }, [hideText])

  /* The curtain is gone once its wipe (or fade) ends, and at once when no
     animation runs, so it can never stay up over the app. */
  useLayoutEffect(() => {
    if (phase !== 'leaving') return
    let live = true
    const leaving = panel.current?.getAnimations?.() ?? []
    void Promise.all(leaving.map((a) => a.finished))
      .catch(() => {})
      .then(() => {
        if (live) setPhase('gone')
      })
    return () => {
      live = false
    }
  }, [phase])

  /* onLoadingComplete runs in the commit that takes the curtain out of the
     DOM, not in the task that asks for that commit. Called beside
     setPhase('gone'), it ran a render early: what it starts (the app's Motion
     features) asked for its chunk while the curtain was still in the DOM. */
  const lastPhase = useRef(phase)
  useLayoutEffect(() => {
    const was = lastPhase.current
    lastPhase.current = phase
    if (was === 'leaving' && phase === 'gone') onLoadingComplete?.()
  }, [phase, onLoadingComplete])

  return (
    <div className={cn('relative w-full h-full', className)}>
      {phase !== 'gone' && (
        <div
          key={round}
          className={cn(
            'mew-curtain inset-0 flex overflow-hidden',
            position === 'fixed' ? 'fixed' : 'absolute'
          )}
          style={{ zIndex }}
          role="status"
          aria-label={ariaLabel}
          aria-live={ariaLive}
        >
          <div
            ref={panel}
            className={cn(
              'mew-curtain-panel w-full h-full',
              phase === 'leaving' && (prefersReducedMotion ? 'is-fading' : 'is-leaving')
            )}
            style={{ backgroundColor: bgColor || undefined }}
          >
            {!bgColor && <div className="w-full h-full bg-black dark:bg-[#5227FF]" />}
          </div>
          <div
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
            style={{ zIndex: zIndex + 1 }}
          >
            <div className="flex flex-wrap justify-center gap-x-3 px-8">
              {loadingText.split('').map((letter, index) => (
                <span
                  key={index}
                  ref={(el) => {
                    letters.current[index] = el
                  }}
                  className={cn('mew-curtain-letter text-4xl font-bold', textClassName)}
                  style={{ '--i': index } as React.CSSProperties}
                >
                  {letter}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
      <div className={cn('w-full h-full', phase === 'shown' && 'invisible')}>{children}</div>
    </div>
  )
}

Preloader.displayName = 'Preloader'

export default Preloader
