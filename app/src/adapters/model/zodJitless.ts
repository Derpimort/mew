/* SEC 3 rider (task 115): the AI SDK parses every provider reply with zod, and zod's
   first parse probes `new Function("")` for its compiled fast path. The webview's CSP
   turns that probe away and reports a policy event on every first parse. jitless
   sets zod to its plain parser from the start, so the probe is skipped. One zod copy
   is in the lockfile (the SDK's peer and this direct dependency are the same one),
   and aiAdapter imports this module first, ahead of any parse. */

import { config } from 'zod'

config({ jitless: true })
