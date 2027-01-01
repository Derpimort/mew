/* Task 86: a rule said in plain talk, before a model is connected. Each
   reader writes exactly the record its documented form writes, with the
   owner's own words as `stated`. The keyless floor's grammar (parse.ts) is
   the only reader, so this module rides its chunk: planPrefs.ts is in main,
   and these readers are not needed there. */

import { UNIT_MIN, budgetText, clockMin, flexRule, subject } from './planPrefs'
import type { PrefPayload, PrefSpec } from './types'

const cleanSaid = (text: string) => text.trim().replace(/[.!]+$/, '')

/** "lunch is 45 minutes, any time between 11:00 and 13:30" → the flex rule
    "lunch between 11:00 and 13:30 for 45 min" writes (one length: that length) */
export function parseFlexSaid(text: string): PrefPayload | null {
  const t = cleanSaid(text)
  const m = t.match(
    /^(.+?)\s+(?:is|takes|lasts|runs)\s+(?:for\s+)?(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:\.\d+)?))?\s*(h|hrs?|hours?|m|mins?|minutes?)\s*,?\s*(?:(?:at\s+)?any\s*time\s+|anywhere\s+|sometime\s+|starting\s+)?between\s+(\S+(?:\s*[ap]m)?)\s+and\s+(\S+(?:\s*[ap]m)?)$/i
  )
  return m ? flexRule(m[1], m[5], m[6], [m[2], m[3], m[4]], t) : null
}

const CLOCK = '(\\d{1,2}(?:[:.]\\d{2})?\\s*(?:am|pm)?|noon)'
const WORK_STOP_SAID = [
  `^i\\s+(?:stop|finish|end|wrap\\s+up)\\s+(?:work(?:ing)?|my\\s+work\\s*day|the\\s+work\\s*day)\\s+(?:at|by)\\s+${CLOCK}$`,
  `^no\\s+work\\s+(?:after|past)\\s+${CLOCK}$`,
  `^(?:my\\s+)?work(?:\\s*day)?\\s+(?:ends|stops|finishes)\\s+(?:at|by)\\s+${CLOCK}$`,
].map((source) => new RegExp(source, 'i'))

/** "I stop work at 16:45" · "no work after 16:45" · "work ends at 16:45" →
    the work stop the planner reads, as "work stop is always at 16:45" writes
    it (plannerTerms' WORK_STOP_MATCH) */
export function parseWorkStop(text: string): PrefPayload | null {
  const t = cleanSaid(text)
  for (const re of WORK_STOP_SAID) {
    const m = t.match(re)
    const at = m ? clockMin(m[1]) : null
    if (at == null) continue
    const hh = String(Math.floor(at / 60)).padStart(2, '0')
    const mm = String(at % 60).padStart(2, '0')
    return { kind: 'time-default', match: 'work stop', value: `starts ${hh}:${mm}`, stated: t }
  }
  return null
}

/** "fitness 3 times a week, 40 min" → the budget "about 3 sessions of fitness
    a week" writes, and the length "fitness takes 40 min" writes: two records,
    one step */
export function parseWeeklyCount(text: string): { pref: PrefPayload; more?: PrefPayload[] } | null {
  const t = cleanSaid(text)
  const m = t.match(
    /^(.+?)\s+(\d+|once|twice)\s*(?:times?|x)?\s+(?:a|per|each|every)\s+week(?:\s*,\s*(?:for\s+)?(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)(?:\s+(?:each|a\s+session|a\s+time))?)?$/i
  )
  if (!m || /\d/.test(m[1])) return null
  const w = m[2].toLowerCase()
  const n = w === 'once' ? 1 : w === 'twice' ? 2 : Number(w)
  const match = subject(m[1])
  if (!match || !(n > 0)) return null
  const spec: Extract<PrefSpec, { t: 'budget' }> = { t: 'budget', unit: 'count', target: n }
  const pref: PrefPayload = {
    kind: 'budget',
    match,
    value: budgetText(spec),
    stated: t,
    spec,
    source: 'stated',
  }
  const mins = m[3] != null ? UNIT_MIN(Number(m[3]), m[4]) : 0
  if (!(mins > 0)) return { pref }
  const name = m[1].replace(/^(the|my)\s+/i, '').trim()
  return { pref, more: [{ kind: 'duration-default', match: name, value: `${mins}m`, stated: t }] }
}

/* what a to-do or a sentence starts with, and what names a time rather than
   a thing: "call mom after lunch" and "gym after work" stay what they were.
   TODO_VERB is shared: the keyless grammar's names (parse.ts: a completion's,
   and a block said with no verb) read it too. A hyphen after the word makes a
   noun ("check-in", "follow-up") */
export const TODO_VERB =
  /^(?:call|ring|phone|e-?mail|text|message|ping|write|send|post|mail|reply|respond|answer|ask|tell|buy|order|pay|book|renew|return|deliver|fix|clean|tidy|wash|water|feed|pick|collect|grab|read|finish|start|do|go|get|make|take|bring|check|submit|file|sign|print|fill|update|follow|review|plan|prep|prepare|cook|meet|visit|see|watch|remember|remind|forget|try|find|keep|free|set|move|put|push|pull|shift|block|schedule|add|hold|repeat|cancel|drop|delete|remove|swap|split|merge|done|undo|i|we|you|he|she|they|it|this|that|there|what|which|when|how|why|who|where|can|could|would|should|shall|will|may|might|does|did|is|are|am|was|were|have|has|had|need|needs|want|wants|got|gotta|let(?:['’]?s)?|just|so|and|but|not)\b(?!-)/i
const WHEN_WORD =
  /^(?:today|tonight|tomorrow|noon|midnight|breakfast|lunch(?:time)?|dinner|work|school|(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*|(?:the|this|next|each|every)\s+\w+)\b/i

/** "paperwork after partner time" → the ordering "paperwork comes after
    partner time" writes */
export function parseOrderSaid(text: string): PrefPayload | null {
  const t = cleanSaid(text)
  const m = t.match(/^(.+?)\s+(?:always\s+)?(?:comes?\s+|goes?\s+)?(before|after)\s+(.+)$/i)
  if (!m || /\d/.test(t)) return null
  const [x, y] = [m[1].trim(), m[3].trim()]
  const words = (s: string) => s.split(/\s+/).length
  if (words(x) > 4 || words(y) > 4 || TODO_VERB.test(x) || WHEN_WORD.test(y)) return null
  return {
    kind: 'ordering',
    match: x.replace(/^(the|my)\s+/i, '').trim(),
    value: `${m[2].toLowerCase()} ${y}`,
    stated: t,
  }
}

/** A rule said in plain talk, the records it writes, or null. `remembered`:
    said after "remember (that)", where parsePref already reads an order. */
export function plainRule(
  text: string,
  remembered = false
): { pref: PrefPayload; more?: PrefPayload[] } | null {
  const one = parseFlexSaid(text) ?? parseWorkStop(text)
  if (one) return { pref: one }
  const counted = parseWeeklyCount(text)
  if (counted || remembered) return counted
  const order = parseOrderSaid(text)
  return order ? { pref: order } : null
}
