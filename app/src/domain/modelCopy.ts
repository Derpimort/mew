/* SEC 5b (task 163): MEW's own words, as the model reads them. A change's result and
   the chat lines a later turn's thread carries are written for the owner, so they
   name outside text as written: the calendar event a clash note names, a meeting that
   just ended, a heads-up's brain lines. The model gets its own copy of those words,
   with each piece of outside text in them quoted as outsideText.ts quotes it (its
   source in brackets, one quoted line). Two doors use this: runTool for a result, and
   the save of a chat line for the thread. */

import { NAME_FORMS } from './blockNames'
import { modelTitle, wordsFrom } from './outsideText'
import { prefValueText, type RuleRead } from './planPrefs'
import { quoted } from './quoted'
import type { Block, ConnectedCalendar } from './types'

/** Outside text, by its words in lower case, each with the form the model reads. */
export type Outside = ReadonlyMap<string, string>

/** The run of outside text that counts as reaching the model: 12 characters in a row
    of it, outside the quoted lines the renderer wrote. */
export const LEAK_RUN = 12

/* plain words: letters, digits, spaces and the marks a short title uses ("Lunch",
   "Gym", "Q3 review") */
const PLAIN = /^[\p{L}\p{N} '’.,&/-]*$/u

/** The outside text a week holds. A calendar's event, and the owner's copy MEW took of
    one (its words are still the calendar's), count under each name MEW gives a block
    (blockNames.ts). Some names stay out, read as written:
    - a name one of the owner's own blocks also carries (the owner wrote those words);
    - a name of plain words under LEAK_RUN characters ("Lunch", "Gym", "today"): no tag
      and no mark, shorter than the run the guard counts, and quoting it would turn
      the same words in MEW's own sentences into the event's;
    - a name under three characters.
    A brain line MEW holds reads as the brain's. */
export function outsideOf(
  blocks: readonly Block[],
  calendars: readonly ConnectedCalendar[],
  brainLines: readonly string[] = []
): Map<string, string> {
  const names = (title: string) => NAME_FORMS.map((form) => form(title))
  /* each distinct title once: a year holds thousands of blocks and a few hundred names */
  const ownTitles = new Set(
    blocks.filter((b) => wordsFrom(b) == null).map((b) => b.title.toLowerCase())
  )
  const own = new Set([...ownTitles].flatMap(names))
  const seen = new Set<string>()
  const out = new Map<string, string>()
  const add = (text: string, read: string) => {
    const key = text.toLowerCase()
    if (key.length > 2 && !own.has(key) && (key.length >= LEAK_RUN || !PLAIN.test(key)))
      out.set(key, read)
  }
  for (const b of blocks) {
    const from = wordsFrom(b)
    if (from == null || seen.has(`${from}\n${b.title}`)) continue
    seen.add(`${from}\n${b.title}`)
    for (const t of new Set(names(b.title))) add(t, modelTitle(b, calendars, t))
  }
  for (const line of brainLines) add(line, quoted('brain', line))
  return out
}

/* the week's names, with the three letters each starts with and the lengths they
   come in (every name has three or more letters), so a line is read once: at each
   place a name could start, only the lengths the week holds are tried */
const indexOf = new WeakMap<Outside, { heads: Set<string>; lengths: number[] }>()
function namesIn(low: string, outside: Outside): string[] {
  let index = indexOf.get(outside)
  if (!index) {
    const keys = [...outside.keys()]
    index = {
      heads: new Set(keys.map((name) => name.slice(0, 3))),
      lengths: [...new Set(keys.map((name) => name.length))].sort((a, b) => a - b),
    }
    indexOf.set(outside, index)
  }
  const found = new Set<string>()
  for (let i = 0; i + 3 <= low.length; i++) {
    if (!index.heads.has(low.slice(i, i + 3))) continue
    for (const length of index.lengths) {
      if (i + length > low.length) break
      const name = low.slice(i, i + length)
      if (outside.has(name)) found.add(name)
    }
  }
  return [...found]
}

/* the week's own quoted lines (the forms the model reads), once per map */
const oursIn = new WeakMap<Outside, Set<string>>()
function oursOf(outside: Outside): Set<string> {
  let ours = oursIn.get(outside)
  if (!ours) oursIn.set(outside, (ours = new Set(outside.values())))
  return ours
}

const literal = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
/* a quoted line: a source in brackets, which may hold a quoted name, then one JSON
   string, with nothing that quoted() writes as an escape or a look-alike left raw */
const QUOTED_LINE = String.raw`\[[^\]"\n<>]*(?:"(?:[^"\\\n<>\u0085\u2028\u2029]|\\.)*"[^\]"\n<>]*)*\] "(?:[^"\\\n<>\u0085\u2028\u2029]|\\.)*"`
const WORD = /[\p{L}\p{N}_]/u

/** `text`, written for the owner, as the model reads it: each outside text in it
    quoted. A name is found whatever its case, since some lines lower a title, and only
    where it stands as words of its own, never inside a longer word; a longer name wins
    over a shorter one inside it, and a name wins over a quoted line that starts where
    it starts. A line quoted already stays as it is when it is one of the week's own (a
    read that quoted its titles itself); anything else that only looks quoted is read
    as text, so a title cannot pass itself off as quoted. */
export function modelCopy(text: string, outside: Outside): string {
  const low = text.toLowerCase()
  const names = namesIn(low, outside).sort((a, b) => b.length - a.length)
  if (!names.length) return text
  const byName = names.map((n) => `(${literal(n)})`).join('|')
  const ours = oursOf(outside)
  const word = (c: string | undefined) => c != null && WORD.test(c)
  const namesOnly = new RegExp(byName, 'giu')
  const swap = (find: RegExp, part: string): string =>
    part.replace(find, (hit: string, ...groups: unknown[]) => {
      const i = groups.findIndex((g) => g !== undefined)
      /* a quoted line: the week's own stays, anything else is read as text */
      if (i === names.length) return ours.has(hit) ? hit : swap(namesOnly, hit)
      const at = groups[groups.length - 2] as number
      const inWord =
        (word(hit[0]) && word(part[at - 1])) ||
        (word(hit[hit.length - 1]) && word(part[at + hit.length]))
      return inWord ? hit : outside.get(names[i])!
    })
  return swap(new RegExp(`${byName}|(${QUOTED_LINE})`, 'giu'), text)
}

const runsOf = new WeakMap<Outside, Set<string>>()
/** Whether `copy` still holds LEAK_RUN characters in a row of any outside text, in any
    case, outside the week's own quoted lines. */
export function leaks(copy: string, outside: Outside): boolean {
  let runs = runsOf.get(outside)
  if (!runs) {
    runs = new Set()
    for (const text of outside.keys())
      for (let i = 0; i + LEAK_RUN <= text.length; i++) runs.add(text.slice(i, i + LEAK_RUN))
    runsOf.set(outside, runs)
  }
  if (!runs.size) return false
  const ours = oursOf(outside)
  const rest = copy
    .replace(new RegExp(QUOTED_LINE, 'gu'), (line) => (ours.has(line) ? '\n' : line))
    .toLowerCase()
  for (let i = 0; i + LEAK_RUN <= rest.length; i++)
    if (runs.has(rest.slice(i, i + LEAK_RUN))) return true
  return false
}

/* whether a text repeats LEAK_RUN characters in a row of an outside title */
function repeats(title: string, text: string): boolean {
  const old = title.toLowerCase()
  const low = text.toLowerCase()
  for (let i = 0; i + LEAK_RUN <= old.length; i++)
    if (low.includes(old.slice(i, i + LEAK_RUN))) return true
  return false
}

/** A block's new title, and whether it keeps the mark of where its old words came
    from: it does while it repeats LEAK_RUN characters in a row of them (the invite's
    words written back are still the invite's), and words of its own drop it. */
export function titled(b: Block, title: string): Pick<Block, 'title' | 'takenFrom'> {
  return { title, takenFrom: repeats(b.title, title) ? b.takenFrom : undefined }
}

/** The calendar whose event a text repeats LEAK_RUN characters in a row of, if any. A
    standing rule keeps it as its mark, so its match reads quoted after the event goes. */
export function markOf(text: string, blocks: readonly Block[]): string | undefined {
  for (const b of blocks) {
    const from = wordsFrom(b)
    if (from != null && repeats(b.title, text)) return from
  }
  return undefined
}

/** The rulebook as the model reads it (its rules, priorities and budgets): a marked
    match as its calendar's quoted text, never a line of the rulebook, and the rest
    through modelCopy. */
export const ruleRead = (calendars: readonly ConnectedCalendar[], outside: Outside): RuleRead => ({
  name: (p) =>
    p.takenFrom == null
      ? modelCopy(p.match, outside)
      : modelTitle({ title: p.match, takenFrom: p.takenFrom }, calendars),
  value: (p) => modelCopy(prefValueText(p), outside),
})

/** What a line is about, when it is about an outside thing: the forms the model reads
    for the event it names, whether every line after its first is brain text (a
    heads-up's recall), and the label it goes by alone. */
export interface About {
  reads: readonly string[]
  tail?: boolean
  label: string
}

/** The calendar event a line is about: each of its names as the model reads them, and
    its label alone, `[calendar "Work"] event`. */
export function aboutEvent(b: Block, calendars: readonly ConnectedCalendar[]): About {
  const reads = NAME_FORMS.map((form) => modelTitle(b, calendars, form(b.title)))
  return { reads, label: `${reads[0].slice(0, reads[0].indexOf('] "') + 1)} event` }
}

/** A heads-up: every line after its first is a line the brain recalled, about an
    event or not. */
export const carrying = (about?: About): About => ({
  reads: about?.reads ?? [],
  tail: true,
  label: about ? `${about.label}, [brain] lines` : '[brain] lines',
})

/* whether a line's copy quotes what it is about: one of the event's names, where the
   week quotes any (a name the owner's own block carries, or a short plain one, reads
   as written), and, for a heads-up, each line after the first as one of the week's
   own quoted lines */
function quotes(copy: string, about: About, outside: Outside): boolean {
  const ours = oursOf(outside)
  const names = about.reads.filter((read) => ours.has(read))
  if (names.length && !names.some((read) => copy.includes(read))) return false
  return (
    !about.tail ||
    copy
      .split('\n')
      .slice(1)
      .every((line) => ours.has(line))
  )
}

/** A chat line as a later turn's thread reads it: its copy (modelCopy). It FAILS
    CLOSED: when the copy still holds a run of outside text (leaks), or the line is
    about an outside thing and the copy does not quote it, the line goes as its label
    alone, never as written. */
export function threadCopy(text: string, outside: Outside, about?: About): string {
  const copy = modelCopy(text, outside)
  if (leaks(copy, outside)) return about?.label ?? '[a line that named outside text]'
  if (about && !quotes(copy, about, outside)) return about.label
  return copy
}
