/* PERF 5: Motion's animation features load after the first paint.

   MEW renders Motion's light `m` components inside one <LazyMotion> (App.tsx)
   whose `features` is loadMotionFeaturesAfterCurtain: once the boot curtain
   has lifted, it calls loadMotionFeatures (PERF 26, below). Its first call imports
   ./motionFeatures (domAnimation) as its own chunk, so the first load carries
   the components and none of the renderer, animation engine or gestures.

   Until the features land, an `m` component renders its `initial` values and
   cannot animate. So a component that mounts before then (useMotionCold)
   renders its final state instead: nothing waits, invisible or offset, for
   code that has not arrived, and nothing moves when it does. A component that
   mounts after keeps its entrance. Motion runs the animate target once the
   features land, and a cold element already sits on it.

   A failed load clears the cache, so the next caller tries again. LazyMotion
   keeps no catch, so the app's one is handed a promise that stays pending
   instead (loadMotionFeaturesAfterCurtain): nothing is raised, every `m`
   component keeps rendering cold, and the app works without its animations. */

import { useState } from 'react'
import type { FeatureBundle } from 'motion/react'

let landed = false
let animation: Promise<FeatureBundle> | null = null
let max: Promise<FeatureBundle> | null = null

/** LazyMotion's features for the app: domAnimation, loaded once. */
export function loadMotionFeatures(): Promise<FeatureBundle> {
  animation ??= import('./motionFeatures').then(
    (features) => {
      landed = true
      return features.default
    },
    (error: unknown) => {
      animation = null
      throw error
    }
  )
  return animation
}

/* PERF 26: the app's LazyMotion asks for its features at its mount, during
   the boot. The boot curtain moves in CSS, so nothing on the first screen
   needs them, and the request waits for the curtain to lift (App.tsx passes
   curtainLifted as its onLoadingComplete). It starts after the first
   screen's largest paint, off the boot's critical path. What mounts before
   the features land renders its final state (useMotionCold). */
let lift: () => void = () => {}
const lifted = new Promise<void>((resolve) => {
  lift = resolve
})

/** The boot curtain has lifted: the app's features may load now. */
export function curtainLifted(): void {
  lift()
}

/** The app's LazyMotion features: domAnimation, once the boot curtain has
    lifted. LazyMotion keeps no catch, so a load that fails leaves this
    pending instead of raising: the app keeps its final looks without them. */
export function loadMotionFeaturesAfterCurtain(): Promise<FeatureBundle> {
  return lifted.then(loadMotionFeatures).catch(() => new Promise<FeatureBundle>(() => {}))
}

/** domMax (drag and layout as well), for a LazyMotion around the one component that drags. */
export function loadMotionFeaturesMax(): Promise<FeatureBundle> {
  max ??= import('./motionFeaturesMax').then(
    (features) => features.default,
    (error: unknown) => {
      max = null
      throw error
    }
  )
  return max
}

/** True when this component mounted before the animation features landed,
    for its whole life. Such a component renders its final state
    (`initial={false}`, or no motion element at all) and plays no entrance. */
export function useMotionCold(): boolean {
  const [cold] = useState(() => !landed)
  return cold
}
