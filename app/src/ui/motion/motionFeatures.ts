/* PERF 5: Motion's animation features as their own chunk: domAnimation, the
   DOM renderer, the animation engine and the hover, press, focus and in-view
   gestures. Only lazyFeatures.ts loads this module, through import(), after
   the first paint (lazy-motion-guard.test.ts holds that). */

export { domAnimation as default } from 'motion/react'
