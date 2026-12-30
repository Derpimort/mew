/* PERF 8 (task 119): the keyless floor rides its own chunk (keylessFloor.ts),
   with one loader (lazy-load rule 1): it caches, never rejects, and a failed
   load is forgotten, so the next ask tries again, under a fresh URL where the
   browser named one. Hydrate starts it in its one wait (rule 2), so the floor
   reads the first line typed after a start, offline too. A send awaits it
   (rule 3); what reads it in the same turn (the drift offer's chips, a chip's
   recheck at its pick) reads `ready()`. While it stays out, a line for the
   floor gets the reload line and its chip, and the week stays as it is (rule 7). */

import { firstUse } from '../../state/firstUse'

export const keyless = firstUse(() => import('./keylessFloor'), 'parseCommand')

/** The keyless floor's chunk, once it has arrived */
export type KeylessFloor = typeof import('./keylessFloor')
