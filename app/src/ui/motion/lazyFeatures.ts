/* PERF 5: Motion's animation features load after the first paint.

   MEW renders Motion's light `m` components inside one <LazyMotion> (App.tsx)
   whose `features` is loadMotionFeatures. Its first call imports
   ./motionFeatures (domAnimation) as its own chunk, so the first load carries
   the components and none of the renderer, animation engine or gestures.

   Until the features land, an `m` component renders its `initial` values and
   cannot animate. So a component that mounts before then (useMotionCold)
   renders its final state instead: nothing waits, invisible or offset, for
   code that has not arrived, and nothing moves when it does. A component that
   mounts after keeps its entrance. Motion runs the animate target once the
   features land, and a cold element already sits on it.

   A failed load clears the cache, so the next caller tries again. LazyMotion
   ignores the failure, and the app keeps working without its animations. */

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
