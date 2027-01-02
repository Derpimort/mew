/* PLANNER 4: the evidence table. A small, vetted set of findings MEW can stand
   behind when someone asks what the research says, with no key and no network:
   the keyless floor answers from it directly, and a keyed or local model gets
   the matching entry in its context so its answer starts from the same ground.

   What goes in: only what the lane research (2026-12-29) supports, each entry
   with how strong it is in plain words and a DOI link to the paper. Popular
   rules of thumb (90-minute cycles, 52/17, Pomodoro, minutes-to-refocus counts,
   days-to-habit counts, ego depletion, chronotype types) stay out as findings;
   when a question names one, the matching entry says what the studies support
   instead and calls the rule of thumb what it is.

   Pure data and string helpers. No I/O. */

import { sourcePreview } from './sources'
import type { SourceRef } from './types'

export interface EvidenceEntry {
  id: 'focus-length' | 'flexible-goals' | 'interruptions' | 'leisure'
  /** the topic words of a question this entry answers */
  topic: RegExp
  /** what to do, in one sentence */
  advice: string
  /** what the studies found, in one sentence */
  finding: string
  /** how strong the evidence is, in plain words */
  strength: string
  /** where the studies stop, said as a pointer (optional) */
  caveat?: string
  /** short citation */
  cite: string
  /** the paper, by DOI */
  url: string
}

export const EVIDENCE: readonly EvidenceEntry[] = [
  {
    id: 'focus-length',
    topic:
      /\b(?:90|ninety)[\s-]*min\w*|\bpomodoro\b|\b52\s*\/\s*17\b|\bultradian\b|\bfocus(?:ed)?\s+(?:blocks?|sessions?|time|stretch\w*)|\bdeep[\s-]work\b|\bhow long\b[^?]*\b(?:focus|concentrate)\b|\b(?:context|task)[\s-]switch\w*|\bmultitask\w*/i,
    advice: 'Keep focus in one unbroken stretch, sized to the work.',
    finding:
      'Finishing a task before you switch keeps your full attention for the next one; switching mid-task leaves part of it behind.',
    strength: 'two lab experiments agree',
    caveat:
      'Set lengths like 90 minutes, 52/17 or Pomodoro are rules of thumb, so pick the length the task needs and keep it whole.',
    cite: 'Leroy, 2009',
    url: 'https://doi.org/10.1016/j.obhdp.2009.04.002',
  },
  {
    id: 'flexible-goals',
    topic:
      /\bsame time (?:every|each) day\b|\bfixed (?:time|slot|schedule)s?\b|\broutines?\b|\bhabits?\b|\bweekly (?:target|goal|quota)s?\b|\bconsisten(?:t|cy)\b/i,
    advice:
      'Give a recurring goal a weekly target with flexible timing: a small daily floor, a cap, and a little reserve for the days that slip.',
    finding:
      'People paid to exercise at any time of day went more often, during the program and after it ended, than people paid only inside one fixed two-hour window.',
    strength: 'one large field experiment, about 2,500 employees, on flexible versus fixed timing',
    cite: 'Beshears et al., 2021',
    url: 'https://doi.org/10.1287/mnsc.2020.3706',
  },
  {
    id: 'interruptions',
    topic:
      /\binterrupt\w*|\bslack\b|\bbuffers?\b|\bmeeting[\s-]heavy\b|\bback[\s-]to[\s-]back\b|\bdaily plan\w*|\bplan(?:ning)? (?:my|the|each) day\b/i,
    advice:
      'On a day full of interruptions, plan for them: leave slack and decide ahead what gives way when something lands.',
    finding:
      'Employees who planned around likely interruptions stayed engaged and productive; a tight time plan helped mainly on calm days.',
    strength: 'observational: a two-week diary study of 187 employees shows a link',
    cite: 'Parke et al., 2018',
    url: 'https://doi.org/10.1037/apl0000278',
  },
  {
    id: 'leisure',
    topic:
      /\bleisure\b|\bfree time\b|\bdown ?time\b|\bschedul\w*\s+(?:my\s+|your\s+)?(?:fun|rest|breaks?|hobb\w*|time off|weekends?)\b|\bplan(?:ning)?\s+(?:my\s+)?(?:fun|weekends?)\b/i,
    advice: 'Give leisure a rough window, like "this afternoon", instead of an exact start time.',
    finding:
      'Fun booked to the minute felt more like work and was enjoyed less; a rough window kept the enjoyment.',
    strength: 'thirteen experiments agree, mostly short lab and online studies',
    cite: 'Tonietto & Malkoc, 2016',
    url: 'https://doi.org/10.1509/jmr.14.0591',
  },
]

/* A research question is question-shaped and asks about worth or evidence.
   Both gates keep the table out of scheduling asks ("block 90 minutes of deep
   work tomorrow" is a request to place, and the grammar takes it). */
const QUESTION_SHAPE =
  /\?\s*$|^\s*(?:is|are|does|do|did|should|shall|what|how|why|which|can|could|will|would|isn't|aren't|doesn't)\b/i
const RESEARCH_CUE =
  /\b(?:better|best|worse|research|science|scientific|stud(?:y|ies)|evidence|proven|prove|really|actually|ideal|optimal|worth|works?|help(?:s|ful)?|effective|good idea|recommend\w*|should i|productive)\b/i

/** The entries a research question asks about, in table order; empty when the
    text is a scheduling ask or names no topic the table covers. */
export function evidenceFor(text: string): EvidenceEntry[] {
  if (!QUESTION_SHAPE.test(text) || !RESEARCH_CUE.test(text)) return []
  return EVIDENCE.filter((e) => e.topic.test(text))
}

/** One entry as a short spoken paragraph: advice, finding, strength, caveat. */
export function evidenceLine(e: EvidenceEntry): string {
  return [e.advice, e.finding, `How strong: ${e.strength} (${e.cite}).`, e.caveat ?? '']
    .filter(Boolean)
    .join(' ')
}

/** One entry as the sources list shows it: the paper by DOI, its short
    citation as the title, and its finding as the preview. */
export function evidenceSource(e: EvidenceEntry): SourceRef {
  const preview = sourcePreview(e.finding)
  return { url: e.url, title: e.cite, ...(preview ? { preview } : {}) }
}

/** The keyless answer to a research question, with its papers as sources;
    null when the table has no entry for it. */
export function evidenceAnswer(text: string): { text: string; sources: SourceRef[] } | null {
  const hits = evidenceFor(text)
  if (!hits.length) return null
  return {
    text: `Here's what the research supports. ${hits.map(evidenceLine).join('\n\n')}`,
    sources: hits.map(evidenceSource),
  }
}
