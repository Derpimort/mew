/* PERF 8 (task 119): the keyless floor rides its own chunk (keylessFloor.ts),
   with one loader (lazy-load rule 1): it caches, never rejects, and a failed
   load is forgotten, so the next ask tries again, under a fresh URL where the
   browser named one. Hydrate starts it in its one wait (rule 2), so the floor
   reads the first line typed after a start, offline too. A send awaits it,
   and so does a tap that reads the grammar (a drop chip, a chip picked on a
   later day) before the chip is spent (rule 3); the drift offer's chips, built
   in the turn that placed the block, read `ready()`. While it stays out, a
   line or such a tap gets the reload line and its chip, and the week stays as
   it is (rule 7). */

import { firstUse } from '../../state/firstUse'

export const keyless = firstUse(() => import('./keylessFloor'), 'parseCommand')

/** The keyless floor's chunk, once it has arrived */
export type KeylessFloor = typeof import('./keylessFloor')
