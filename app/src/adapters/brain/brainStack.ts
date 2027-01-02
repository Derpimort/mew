/* The brain stack's chunk (PERF 2): the gbrain HTTP port, the page builders
   with the record format they write, the people a title names (for the
   pre-meeting recall) and the chat batcher. It loads on first brain use
   (state/lazyBrain.ts), and with a brain on, hydrate starts it; a profile with
   the brain off never asks for it. The guard in
   state/__tests__/lazy-first-use-guard.test.ts keeps it off the static import
   graph. */

export { createGbrainHttp } from './gbrainHttp'
export { replayBackfill, sidecarHoldsBackfill } from './backfill'
export {
  blockEventPage,
  chatBatchPage,
  condenseChatPage,
  condensedChatSlug,
  debriefPage,
  forgottenPrefPage,
  forgottenRulePage,
  keptPage,
  learnedRulePage,
  makeChatBatcher,
  parsePrefBody,
  peopleFrom,
  prefPage,
} from './senses'
