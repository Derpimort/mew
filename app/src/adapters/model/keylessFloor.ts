/* PERF 8 (task 119): the keyless floor's chunk entry. The grammar
   (domain/parse.ts), the rules floor (rules.ts) with its line reads
   (lineReads.ts), and the chip resolver (domain/chipEffect.ts) load here,
   through the one loader in keylessChunk.ts, which hydrate starts. The chip
   reader (domain/replyPreview.ts, its own chunk) reads the same grammar, so
   the two chunks share it; both start in hydrate. */

export { createRulesAdapter } from './rules'
export { captureLeadIn, parseCommand } from '../../domain/parse'
export { chipReplyEffect, chipStillMeans } from '../../domain/chipEffect'
