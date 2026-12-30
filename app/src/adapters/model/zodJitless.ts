/* SEC 3 rider (task 115): the AI SDK builds its zod schemas as its chunk loads, and a
   zod object schema built with zod's compiled fast path on probes `new Function("")`.
   The page's CSP turns that probe away and reports a policy event on the first model
   turn. zod reads this global object as its config when its own module loads, so
   setting jitless here, from MEW's entry (main.tsx's first import), puts zod on its
   plain parser before any chunk that carries zod has run, and the probe is skipped.
   It imports nothing: a module that imported zod would load zod's chunk first. */

const g = globalThis as { __zod_globalConfig?: Record<string, unknown> }
g.__zod_globalConfig = { ...g.__zod_globalConfig, jitless: true }
