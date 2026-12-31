/* PLANNER (task 102): the words of a week ask. "plan my week: paperwork 4h,
   gaming 3 sessions, partner time long block, personal time 21h" names what
   the week should hold; "plan fitness this week" and "plan 3h of paperwork
   this week" name one thing alone. Each item keeps the owner's own title,
   with the amount and the scope words taken out. "plan my budgets this
   week" names what the budgets still ask, alone. A bare "plan my week" is
   the ritual's ask (RITUAL_ASK), read where it is routed. Rides the keyless
   chunk with the grammar. */

import type { WeekAsk, WeekItem } from './types'

/** "plan my week: …", the list after the colon or the dash */
const WEEK_LIST = /^\s*plan(?:\s+out)?\s+(?:my|the)\s+week\s*[:—–-]\s*([\s\S]+?)[\s.!]*$/i
/** "plan fitness this week", "plan 3h of paperwork for this week" */
const THIS_WEEK = /^\s*plan\s+([\s\S]+?)\s+(?:for\s+)?this\s+week[\s.!]*$/i
/** "plan my budgets this week", "plan what my budgets still ask": what the
    budgets reader's tap says (planningContext.ts budgetsTap) */
const BUDGETS =
  /^\s*plan\s+(?:what\s+)?(?:my|the)\s+budgets?(?:\s+(?:still\s+)?ask)?(?:\s+(?:for\s+)?this\s+week)?[\s.!]*$/i

const LONG = /\b(?:a\s+|one\s+)?long(?:er)?\s+block\b/i
const SESSIONS = /\b(\d{1,2})\s*(?:x|×|sessions?|times?)(?=\s|$)/i
const HOURS =
  /\b(\d{1,3}(?:\.\d+)?)\s*(?:h|hrs?|hours?)(?:\s*(\d{1,2})\s*(?:m|mins?|minutes?))?(?=\s|$)/i
const MINUTES = /\b(\d{1,4})\s*(?:m|mins?|minutes?)(?=\s|$)/i
/** words that say which part of the week, never what goes in it */
const NOT_AN_ITEM =
  /^(?:(?:the\s+)?(?:rest|remainder)\b.*|out|for|ahead|it|things|everything(?:\s+else)?|stuff|my|the|this|week|days?)$/i
/** a day or a clock time: the day grammar's, not a week item */
const DAY_OR_TIME =
  /\b(?:today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b|\d{1,2}[:.]\d{2}|\b(?:am|pm)\b/i

const cut = (t: string, m: RegExpMatchArray) =>
  `${t.slice(0, m.index)} ${t.slice((m.index ?? 0) + m[0].length)}`.replace(/\s+/g, ' ').trim()

/** One item, or null when the part says something this grammar leaves to
    another (a day, a time, a number it has no unit for). */
export function weekItemOf(part: string): WeekItem | null {
  let t = part.trim()
  if (!t || DAY_OR_TIME.test(t)) return null
  const item: WeekItem = { title: '' }
  const long = t.match(LONG)
  if (long) {
    item.long = true
    t = cut(t, long)
  }
  const sessions = t.match(SESSIONS)
  const hours = sessions ? null : t.match(HOURS)
  const minutes = sessions || hours ? null : t.match(MINUTES)
  if (sessions) {
    item.sessions = Number(sessions[1])
    t = cut(t, sessions)
  } else if (hours) {
    item.minutes = Math.round(Number(hours[1]) * 60) + Number(hours[2] ?? 0)
    t = cut(t, hours)
  } else if (minutes) {
    item.minutes = Number(minutes[1])
    t = cut(t, minutes)
  }
  const title = t
    .replace(/^(?:out|in)\s+/i, '')
    .replace(/^(?:of|for)\s+/i, '')
    .replace(/\s+(?:of|for|a\s+week|each\s+week|per\s+week)$/i, '')
    .replace(/^(?:the|my|some|a|an)\s+/i, '')
    .trim()
  if (!title || /\d/.test(title) || NOT_AN_ITEM.test(title)) return null
  if (item.sessions === 0 || item.minutes === 0) return null
  return { ...item, title }
}

/** The week ask a line makes, or null when it makes none. */
export function parseWeekAsk(text: string): WeekAsk | null {
  if (BUDGETS.test(text)) return { items: [], only: true }
  const list = text.match(WEEK_LIST)
  if (list) {
    const items = list[1]
      .split(/\s*[,;]\s*|\s+and\s+|\s*\+\s*/i)
      .filter((p) => p.trim())
      .map(weekItemOf)
    return items.length && items.every((x) => x) ? { items: items as WeekItem[] } : null
  }
  const one = text.match(THIS_WEEK)
  if (one) {
    const item = weekItemOf(one[1])
    return item ? { items: [item], only: true } : null
  }
  return null
}
