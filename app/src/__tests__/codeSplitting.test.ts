/* Bundle-shape guard: three.js stays out of the bundle entirely.

   three.js + @react-three/fiber were the app's heaviest dependency, reached only
   through the ambient aurora and the companion blob. Both ambient WebGL anims were
   removed (they pegged a rAF loop and heated the machine for pure ornament), and
   the libraries were dropped from the app. This test runs the real production build
   (in memory, no writes) and asserts no emitted chunk is three.js / @react-three —
   so a stray re-introduction (a new `import 'three'`, a re-added dependency) trips
   here rather than shipping a 3D engine the UI no longer renders.

   It also keeps the main-chunk size budget (acceptance #1: "main chunk < 500 kB"). */

import { beforeAll, describe, expect, it } from 'vitest'
import { build, type Rollup } from 'vite'
import { motionOnDemand } from '../../vite.config'

/** A chunk's file name matches three.js / @react-three (their code). */
const isThreeChunk = (file: string) => /three|react-three|fiber/i.test(file)

/** The entry's main JS chunk must stay under this minified size (acceptance #1:
    "main chunk < 500 kB"). The headroom catches real regressions without
    flapping on small additions. */
const MAIN_CHUNK_LIMIT = 500 * 1024

let chunks: Rollup.OutputChunk[]
let entry: Rollup.OutputChunk

beforeAll(async () => {
  // write:false keeps this hermetic — build in memory, inspect, touch no dist.
  const result = await build({
    root: process.cwd(),
    logLevel: 'error',
    build: { write: false },
  })
  const out = Array.isArray(result) ? result[0] : result
  if (!('output' in out)) throw new Error('expected a rollup build output (not a watcher)')
  chunks = out.output.filter((o): o is Rollup.OutputChunk => o.type === 'chunk')
  const e = chunks.find((c) => c.isEntry)
  if (!e) throw new Error('no entry chunk emitted')
  entry = e
}, 120_000)

describe('three.js stays out of the bundle entirely', () => {
  it('emits no three.js / @react-three chunk', () => {
    const threeChunks = chunks.filter((c) => isThreeChunk(c.fileName))
    expect(threeChunks).toEqual([])
  })
})

describe('Motion 15 on-demand features', () => {
  it('keeps projection, layout and drag modules out of vendor and the eager graph', () => {
    const vendor = chunks.find((chunk) => chunk.name === 'vendor')
    expect(vendor).toBeDefined()
    expect(Object.keys(vendor!.modules).filter((id) => motionOnDemand(id))).toEqual([])

    /* Since PERF 5 the app renders `m` components with domAnimation, which
       has no layout or drag, so the build may hold none of these modules (the
       one list that drags brings domMax itself, and nothing renders it yet).
       Wherever they are, they stay out of the first load. */
    const onDemand = chunks.filter((chunk) =>
      Object.keys(chunk.modules).some((id) => motionOnDemand(id))
    )
    const eager = new Set<string>()
    const visit = (file: string) => {
      if (eager.has(file)) return
      eager.add(file)
      const chunk = chunks.find((candidate) => candidate.fileName === file)
      chunk?.imports.forEach(visit)
    }
    visit(entry.fileName)
    for (const chunk of onDemand) {
      expect(eager.has(chunk.fileName), `${chunk.fileName} is statically imported`).toBe(false)
    }
  })
})

/* PERF 5: Motion's animation features (domAnimation: the renderer, the
   animation engine and the gestures) load with import() after the first paint,
   from src/ui/motion/motionFeatures.ts. The first load keeps the light `m`
   components and LazyMotion, and none of these modules. */
const ANIMATION_FEATURES =
  /[\\/](?:framer-motion[\\/]dist[\\/]es[\\/](?:render[\\/]dom[\\/](?:features-animation|create-visual-element)|motion[\\/]features[\\/](?:animation[\\/]index|gestures))|motion-dom[\\/]dist[\\/]es[\\/]render[\\/](?:VisualElement|dom[\\/]DOMVisualElement|html[\\/]HTMLVisualElement|svg[\\/]SVGVisualElement|utils[\\/]animation-state))\.mjs$/
const FEATURES_MODULE = /[\\/]src[\\/]ui[\\/]motion[\\/]motionFeatures\.ts$/
const MOTION_MODULE = /[\\/]node_modules[\\/](?:motion|framer-motion|motion-dom|motion-utils)[\\/]/

/** The entry's file and every file it reaches through static imports. */
function firstLoad(): Set<string> {
  const eager = new Set<string>()
  const visit = (file: string) => {
    if (eager.has(file)) return
    eager.add(file)
    chunks.find((candidate) => candidate.fileName === file)?.imports.forEach(visit)
  }
  visit(entry.fileName)
  return eager
}

describe("PERF 5: Motion's animation features load after the first paint", () => {
  it('the features module rides a lazy chunk', () => {
    const features = chunks.find((chunk) =>
      Object.keys(chunk.modules).some((id) => FEATURES_MODULE.test(id))
    )
    expect(features, 'no chunk holds src/ui/motion/motionFeatures.ts').toBeDefined()
    expect(firstLoad().has(features!.fileName), `${features!.fileName} is in the first load`).toBe(
      false
    )
  })

  it('the first load holds none of the renderer, animation engine or gestures', () => {
    const eager = firstLoad()
    const inFirstLoad = chunks
      .filter((chunk) => eager.has(chunk.fileName))
      .flatMap((chunk) =>
        Object.keys(chunk.modules)
          .filter((id) => ANIMATION_FEATURES.test(id))
          .map((id) => `${chunk.fileName}: ${id.replace(/^.*[\\/]node_modules[\\/]/, '')}`)
      )
    expect(inFirstLoad).toEqual([])
    const lazy = chunks.filter(
      (chunk) =>
        !eager.has(chunk.fileName) &&
        Object.keys(chunk.modules).some((id) => ANIMATION_FEATURES.test(id))
    )
    expect(
      lazy.length,
      'no lazy chunk holds them either, so the check reads nothing'
    ).toBeGreaterThan(0)
  })

  it("Vite's preload helper rides vendor, as it did while Motion's own import() pulled it there", () => {
    const vendor = chunks.find((chunk) => chunk.name === 'vendor')
    const holders = chunks
      .filter((chunk) => '\0vite/preload-helper.js' in chunk.modules)
      .map((chunk) => chunk.fileName)
    expect(holders).toEqual([vendor?.fileName])
  })

  it("Motion's first-paint part rides vendor, so main carries none of it", () => {
    const eager = firstLoad()
    const motion = chunks
      .filter((chunk) => eager.has(chunk.fileName))
      .flatMap((chunk) =>
        Object.entries(chunk.modules)
          .filter(([id]) => MOTION_MODULE.test(id))
          .map(([id, module]) => ({
            chunk: chunk.name,
            id: id.replace(/^.*[\\/]node_modules[\\/]/, ''),
            bytes: module.renderedLength,
          }))
      )
    expect(
      motion.length,
      'the first load holds no Motion module, so the check reads nothing'
    ).toBeGreaterThan(0)
    const total = motion.reduce((sum, module) => sum + module.bytes, 0)
    const listing = [...motion]
      .sort((a, b) => b.bytes - a.bytes)
      .map((module) => `${module.chunk} ${module.bytes} ${module.id}`)
      .join('\n')
    expect(
      motion
        .filter((module) => module.chunk !== 'vendor')
        .map((module) => `${module.chunk}: ${module.id}`),
      `Motion in the first load, ${motion.length} modules, ${total} B rendered:\n${listing}`
    ).toEqual([])
  })
})

/* PERF 26: the boot curtain moves in CSS, so nothing on the first screen
   needs AnimatePresence, Motion's exit machinery. It rides the lazy chunks of
   the surfaces that animate an exit. */
const ANIMATE_PRESENCE =
  /[\\/]framer-motion[\\/]dist[\\/]es[\\/]components[\\/]AnimatePresence[\\/]/

describe('PERF 26: AnimatePresence is not in the first load', () => {
  it('no first-load chunk holds a module of AnimatePresence', () => {
    const eager = firstLoad()
    const inFirstLoad = chunks
      .filter((chunk) => eager.has(chunk.fileName))
      .flatMap((chunk) =>
        Object.keys(chunk.modules)
          .filter((id) => ANIMATE_PRESENCE.test(id))
          .map((id) => `${chunk.fileName}: ${id.replace(/^.*[\\/]node_modules[\\/]/, '')}`)
      )
    expect(inFirstLoad).toEqual([])
    const lazy = chunks.filter(
      (chunk) =>
        !eager.has(chunk.fileName) &&
        Object.keys(chunk.modules).some((id) => ANIMATE_PRESENCE.test(id))
    )
    expect(
      lazy.length,
      'no lazy chunk holds it either, so the check reads nothing'
    ).toBeGreaterThan(0)
  })
})

describe('main chunk budget (acceptance #1)', () => {
  it('the entry chunk is under 500 kB minified', () => {
    const bytes = Buffer.byteLength(entry.code)
    expect(bytes).toBeLessThan(MAIN_CHUNK_LIMIT)
  })
})
