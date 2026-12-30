/* PERF 25 (task 204): the tool executors ride their own chunk (executors.ts),
   with one loader (lazy-load rule 1): it caches, never rejects, and a failed
   load is forgotten, so the next ask tries again, under a fresh URL where the
   browser named one. Hydrate starts it at idle once the week is on screen and
   waits for it in its one wait (rule 2), so first paint goes first and a first
   tool call seldom waits. A send awaits it before its turn runs, and a tap
   that runs an executor awaits it before it acts (rule 3). While it stays out,
   the line or the tap gets the reload line and its chip, and the week stays
   as it is: nothing runs, so no change lands and no undo step is taken
   (rule 7). */

import { firstUse } from './firstUse'

export const executorsChunk = firstUse(() => import('./executors'), 'createExecutors')

/** The load, started once the page has painted and is idle: at the first idle
    moment (at the latest a second on), or where the engine has no idle
    callback, just after the next frame (at the latest a second on, for a page
    that paints none while hidden). Where there are no frames at all (the test
    runner), at once. Resolves when the load ends, with the chunk or null. */
export function loadAtIdle(): Promise<unknown> {
  if (executorsChunk.ready()) return Promise.resolve(executorsChunk.ready())
  if (typeof requestIdleCallback === 'function')
    return new Promise((done) =>
      requestIdleCallback(() => done(executorsChunk.load()), { timeout: 1000 })
    )
  if (typeof requestAnimationFrame !== 'function') return executorsChunk.load()
  return new Promise((done) => {
    let started = false
    const start = () => {
      if (started) return
      started = true
      done(executorsChunk.load())
    }
    requestAnimationFrame(() => setTimeout(start, 0))
    setTimeout(start, 1000)
  })
}
