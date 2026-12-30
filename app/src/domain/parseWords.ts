/* PERF 8 (task 119): the parser's words that the first load reads. The
   parser (parse.ts) rides the keyless floor's chunk, which hydrate starts;
   the root tag is read by the standing days, the life tags and the weekly
   nudge at once, and the onboarding box turns its words into an ask before
   any send, so these stay in main. parse.ts re-exports them. */

import type { PrefPayload, Tag } from './types'
import { normTitle } from './insights'

/* the root knows the owner's life (round-299 R1, carried by #298): partner
   and personal time, the chores and a float (the owner's free slot: it takes
   its use's tag, else private) are private wherever they stand; paperwork,
   housework and chores name the owner's own errands, so "paperwork review"
   stays private (#298) */
const PRIVATE_WORDS =
  /\b(walk|lunch|dinner|family|(?:partner|personal|me)[\s-]time|time\s+with\s+(?:my\s+)?partner|kids?|friends?|groceries|errand|date|movie|read(ing)?|paperwork|housework|chores?|floats?)\b/i
/* fitness is health, whether or not a rule names it (ruling 4309): a tag that
   flipped when a rule was taught would recolour the owner's blocks */
const HEALTH_WORDS = /\b(doctor|dentist|therapy|checkup|meditat|health|gym|yoga)\b/i
/* a run or a swim is health when the title is the activity itself ("run",
   "morning run", "run 5k", "evening swim"); "Release dry run", "Run payroll"
   and "Test run" keep their root tag (round-299 R1) */
const ACTIVITY =
  /^(?:(?:early|morning|lunch(?:time)?|afternoon|evening|night|long|easy|quick|short|slow|tempo|go\s+for\s+a|\d+(?:\.\d+)?\s*(?:k|km|mi|miles?))\s+)*(?:run|running|jog|jogging|swim|swimming)(?:\s+(?:\d+(?:\.\d+)?\s*(?:k|km|mi|miles?|m|laps?|min|mins|minutes?|h|hrs?|hours?)|laps?))*(?:\s+with\s+[\w'-]+)?$/i
/* fitness, a workout, exercise and training are health, and gaming and games
   private, wherever they stand, unless the title reads as work (task 145): a
   work object right after the word ("training budget review", "Fitness
   tracker data review", "Games analytics review"), a work audience ("Training
   plan for new hires"), the word as a verb on a work object or audience
   ("Exercise the release checklist", "Training a new hire": an article alone
   is the owner's own, as in "Exercise the dog" or "Training a 10k") or a
   work area right before it ("Security training"). "Workout plan" and
   "Fitness tracker" stay the owner's */
const ACTS = '(fitness|workouts?|exercis\\w*|training)|gaming|games'
const AREAS =
  'security|compliance|onboarding|sales|product|staff|employees?|customers?|clients?|safety|leadership|management|vendor|privacy|new[\\s-]hires?'
const OBJECTS =
  '(?:budget|review|checklist|report|doc|deck|material|module|model)s?|data|analytics|polic(?:y|ies)'
const LIFE_ACTS = new RegExp(`\\b(?:${ACTS})\\b`, 'i')
const WORK_READING = new RegExp(
  `\\b(?:${ACTS})\\s+(?:(?:plan|tracker)s?\\s+)?(?:${OBJECTS})\\b|\\b(?:exercis\\w*|training)\\s+(?:the|an?|our)\\s+(?:\\w+\\s+){0,2}(?:${OBJECTS}|${AREAS})\\b|\\b(?:for\\s+(?:${AREAS})|(?:${AREAS})\\s+(?:${ACTS}))\\b`,
  'i'
)
const REST_WORDS = /\b(rest|break|recover|nap|unwind|off)\b/i

export function inferTag(title: string): Tag {
  if (REST_WORDS.test(title)) return 'rest'
  if (HEALTH_WORDS.test(title) || ACTIVITY.test(title.trim())) return 'health'
  const act = LIFE_ACTS.exec(title)
  if (act && !WORK_READING.test(title)) return act[1] ? 'health' : 'private'
  if (PRIVATE_WORDS.test(title)) return 'private'
  return 'work'
}

/** The owner's word on a thing's area: the tag a rule of theirs gives that
    match (any spec with a 'tag'; today a priority's area). */
export function ownTag(match: string, prefs: readonly PrefPayload[] = []): Tag | undefined {
  return prefs
    .map((p) =>
      normTitle(p.match) === normTitle(match) && p.spec && 'tag' in p.spec ? p.spec.tag : undefined
    )
    .find(Boolean)
}

/** Whether a thing is work, from one source (ruling 4441; round 2 of #298,
    item 10): the owner's word first, a rule of theirs that names the thing's
    area (a priority's tag), else the root tag above. The standing days and
    the life tags (lifeTag.ts) both read it. */
export function workThing(match: string, prefs: readonly PrefPayload[] = []): boolean {
  return (ownTag(match, prefs) ?? inferTag(match)) === 'work'
}

export function asDayDump(text: string): string {
  return /^(?:block|schedule|add|hold|plan|shape|set\s+up|lay\s+out|propose)\b/i.test(text)
    ? text
    : `plan my day: ${text}`
}
