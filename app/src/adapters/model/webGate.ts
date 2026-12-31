/* SEC 3 (task 115): text from the web never changes the owner's week or memory by
   itself. From the first web result in a turn, each change a tool would make in
   that turn is OFFERED: MEW says it in one line, with a "do it" chip, and the
   owner's tap makes exactly that change, with its receipt and undo. Reads go on,
   and a turn that has not searched works as before.
   - The key route learns of a search from the provider's own stream, ahead of the
     SDK's tool runner (searchWatch below); the plan route from Claude Code's
     WebSearch tool use (claudeCode.ts). Each tells the turn's executor
     (markSearched), and runTool asks it before every call.
   - A reply in a turn that searched links only to the pages that search returned
     (`linkable`, read by the chat's link renderer: domain/links.ts). */

import type { LanguageModelMiddleware } from 'ai'
import type { ToolExecutor } from './types'
import { CLEAR_SCOPES, PREF_KINDS, type PrefKind, type PrefSpec } from '../../domain/types'
import { normalizeSpec, specValueText } from '../../domain/planPrefs'
import { normalizeRrule } from '../../domain/recurrence'
import { addDaysKey, fmtDowLong, fmtShortDate, fmtTime } from '../../domain/time'
import { clampInt, optInt } from './ruleArgs'
/* the tools that change nothing (one list with the MCP annotations): every other
   tool is offered after a search until it is listed there */
import { READ_ONLY_TOOLS } from './readOnly'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Whether this call changes the week, the inbox, memory or settings. propose_day
    sets the day only with apply: true; without it, it posts a proposal. */
export function changesSomething(name: string, input: unknown): boolean {
  if (name === 'propose_day') return isRecord(input) && input.apply === true
  return !READ_ONLY_TOOLS.has(name)
}

/* ── the offer's line: every field the call sets, as the change will use it ──
   The line is all the owner reads before the tap, so it names each field the
   call sets, at the value the tool will act on (runTool's own ranges), and a
   rule word for word. web-gate.test.ts walks every changing tool's schema and
   checks that each field changes the line. */

const TAGS = ['work', 'private', 'health', 'rest']
const SCOPE: Record<string, string> = {
  this: 'this one only',
  following: 'this one and the ones after it',
  series: 'the whole series',
}
const BYDAY: Record<string, string> = {
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
}

/** the model's words, whole, in quotes (the row shows them as plain text) */
const words = (v: unknown): string =>
  typeof v === 'string' && v.trim() ? `"${v.replace(/\s+/g, ' ').trim()}"` : ''
const int = (v: unknown, lo: number, hi: number) => optInt(v, lo, hi)
const hhmm = (min: number | undefined): string => (min == null ? '' : fmtTime(min))
const minutes = (n: number | undefined): string =>
  n == null ? '' : `${n} minute${Math.abs(n) === 1 ? '' : 's'}`
const join = (parts: string[], sep = ' ') => parts.filter(Boolean).join(sep)
const tagOf = (v: unknown): string => (TAGS.includes(v as string) ? (v as string) : '')

/** "today", "tomorrow", "Friday", "Friday Jan 8"; "9 days from today" without today's key */
function dayName(offset: number | undefined, today?: string): string {
  if (offset == null) return ''
  if (offset === 0) return 'today'
  if (offset === 1) return 'tomorrow'
  if (!today) return `${offset} days from today`
  const key = addDaysKey(today, offset)
  return offset < 7 ? fmtDowLong(key) : `${fmtDowLong(key)} ${fmtShortDate(key)}`
}
const onDay = (offset: number | undefined, today?: string) => {
  const d = dayName(offset, today)
  return offset != null && offset > 1 ? `on ${d}` : d
}
/** a start the model gave to pick one of several blocks: a clock time as it
    reads, any other words in quotes */
const atText = (v: unknown): string =>
  typeof v === 'string' && /^\s*\d{1,2}([:.]\d{2})?\s*([ap]\.?m\.?)?\s*$/i.test(v)
    ? v.trim()
    : words(v)
/** the block a call aims at: its words, and the start that picks one of several */
const target = (o: Record<string, unknown>) =>
  join([words(o.query) || 'a block', atText(o.at) && `(the one at ${atText(o.at)})`])
/** "to Friday at 9:00", "to Friday", "to 9:00", or nothing */
const toWhen = (day: string, at: string) =>
  day || at ? `to ${day && at ? `${day} at ${at}` : day || at}` : ''
const scoped = (v: unknown) => (SCOPE[v as string] ? `, for ${SCOPE[v as string]}` : '')

/** a recurrence as normalizeRrule keeps it */
function repeats(raw: unknown): string {
  if (!isRecord(raw)) return ''
  const r = normalizeRrule({
    ...raw,
    byday: typeof raw.byday === 'string' ? raw.byday.split(',') : raw.byday,
  })
  if (!r) return ''
  const n = r.interval
  const cadence =
    r.freq === 'DAILY'
      ? n > 1
        ? `every ${n} days`
        : 'every day'
      : n > 1
        ? `every ${n} weeks`
        : 'every week'
  const days =
    r.freq === 'WEEKLY' && r.byday?.length ? `on ${r.byday.map((d) => BYDAY[d]).join(', ')}` : ''
  return join([
    'repeating',
    cadence,
    days,
    r.until ? `until ${r.until}` : '',
    r.count ? (r.count === 1 ? '(once)' : `(${r.count} times)`) : '',
  ])
}

/** one place in plan_blocks, at runTool's values */
function place(p: Record<string, unknown>, today?: string): string {
  const start = int(p.startMin, 0, 1439)
  const length = int(p.durationMin, 15, 600)
  return join(
    [
      join([
        words(p.title) || 'a block',
        onDay(int(p.dayOffset, 0, 13), today),
        start == null ? '' : `${p.startStated === true ? 'at exactly' : 'at'} ${hhmm(start)}`,
        length == null
          ? ''
          : `${p.durationStated === true ? 'for exactly' : 'for'} ${minutes(length)}`,
      ]),
      `tagged ${tagOf(p.tag) || 'work'}`,
      p.protected === true ? 'protected' : p.protected === false ? 'movable' : '',
      p.attention === 'background' ? 'in the background' : '',
      int(p.dueMin, 0, 1439) == null ? '' : `due by ${hhmm(int(p.dueMin, 0, 1439))}`,
      p.allowOverlap === true ? 'even over what is there' : '',
      repeats(p.recurrence),
    ],
    ', '
  )
}

/** a rule's spec as normalizeSpec keeps it, every field named */
function specText(spec: PrefSpec): string {
  const more =
    spec.t === 'priority' && spec.tag
      ? `for ${spec.tag}`
      : spec.t === 'anchor' && spec.weekendToleranceMin != null
        ? `give or take ${spec.weekendToleranceMin} min at weekends`
        : spec.t === 'flex' && spec.skippable
          ? 'skippable'
          : spec.t === 'float' && spec.useByDay
            ? Object.entries(spec.useByDay)
                .map(([d, use]) => `${d}: ${use}`)
                .join(', ')
            : spec.t === 'budget' && spec.days?.length && spec.dailyFloorMin == null
              ? `on ${spec.days.join(', ')}`
              : ''
  return join([specValueText(spec), more], ', ')
}

/** The change in one line, from the call itself, as the owner reads it in the
    offer: "clear the week's open blocks", "keep the rule "gym: at 7:00" (anchor)".
    Every field the call sets is named; a rule word for word, as runTool keeps it.
    `today` (the store's day key) names the weekday of a day offset. */
export function offerLine(name: string, input: unknown, today?: string): string {
  const o = isRecord(input) ? input : {}
  switch (name) {
    case 'plan_blocks': {
      /* runTool places only an entry with a title */
      const places = (Array.isArray(o.places) ? o.places.filter(isRecord) : []).filter(
        (p) => typeof p.title === 'string' && p.title.trim()
      )
      const frees = (Array.isArray(o.frees) ? o.frees.filter(isRecord) : []).map((f) => {
        const from = clampInt(f.startMin, 0, 1439, 13 * 60)
        return join([
          dayName(clampInt(f.dayOffset, 0, 13, 0), today),
          `${hhmm(from)}–${hhmm(clampInt(f.endMin, 0, 1439, 17 * 60))}`,
        ])
      })
      return (
        join(
          [
            places.length
              ? `put ${places.map((p) => place(p, today)).join('; ')}, with a breather beside ${places.length > 1 ? 'them' : 'it'} if your day's pacing calls for one`
              : '',
            frees.length ? `keep ${frees.join(' and ')} free` : '',
          ],
          '; and '
        ) || 'place blocks in your week'
      )
    }
    case 'complete_task':
      return join(['mark', target(o), 'done'])
    case 'uncomplete_task':
      return join([
        'reopen',
        words(o.blockId) && `id ${words(o.blockId)}`,
        target(o),
        onDay(int(o.fromDayOffset, -6, 6), today),
      ])
    case 'move_task': {
      const day = dayName(int(o.toDayOffset, 0, 13), today)
      const at = hhmm(int(o.toStartMin, 0, 1439))
      return `${join(['move', target(o), toWhen(day, at)])}${
        o.allowOverlap === true ? ', even over what is there' : ''
      }${scoped(o.scope)}`
    }
    case 'move_relative': {
      const how =
        o.direction === 'earlier' || o.direction === 'later'
          ? `${minutes(int(o.amountMin, 5, 600) ?? 30)} ${o.direction}`
          : o.direction === 'next_day'
            ? 'to the next day'
            : 'to the next clear slot'
      return join(['move', target(o), how])
    }
    case 'capture_intention':
      return join(['add', words(o.title) || 'a note', 'to your inbox'])
    case 'edit_block': {
      const start = int(o.startMin, 0, 1439)
      const length = int(o.durationMin, 5, 720)
      const end = int(o.endMin, 1, 1440)
      const changes = [
        words(o.title) && `rename it ${words(o.title)}`,
        start == null ? '' : `start it at ${hhmm(start)}`,
        length != null
          ? `make it ${minutes(length)} long`
          : end != null
            ? `end it at ${hhmm(end)}`
            : '',
        tagOf(o.tag) && `tag it ${o.tag}`,
        o.attention === 'background'
          ? 'move it to the background'
          : o.attention === 'focus'
            ? 'make it focus work'
            : '',
        int(o.dueMin, 0, 1439) == null ? '' : `set it due by ${hhmm(int(o.dueMin, 0, 1439))}`,
      ].filter(Boolean)
      return `change ${target(o)}${changes.length ? `: ${changes.join(', ')}` : ''}${scoped(o.scope)}`
    }
    case 'resize_block': {
      const by = int(o.deltaMin, -600, 600)
      const length = int(o.durationMin, 5, 720)
      const how =
        by != null
          ? `${minutes(Math.abs(by))} ${by >= 0 ? 'longer' : 'shorter'}`
          : length != null
            ? `${minutes(length)} long`
            : ''
      return `${join(['make', target(o), how])}${scoped(o.scope)}`
    }
    case 'duplicate_block': {
      const day = dayName(int(o.toDayOffset, 0, 13), today)
      const at = hhmm(int(o.toStartMin, 0, 1439))
      return join([join(['copy', target(o), toWhen(day, at)]), repeats(o.recurrence)], ', ')
    }
    case 'split_block': {
      const from = int(o.aroundStartMin, 0, 1439)
      const until = int(o.aroundEndMin, 1, 1440)
      const around =
        from != null && until != null
          ? `around ${hhmm(from)}–${hhmm(until)}`
          : words(o.aroundQuery)
            ? join([
                'around',
                words(o.aroundQuery),
                atText(o.aroundAt) && `(the one at ${atText(o.aroundAt)})`,
              ])
            : ''
      return `${join(['split', target(o), around])}${scoped(o.scope)}, with a breather beside it if your day's pacing calls for one`
    }
    case 'merge_blocks':
      return join([
        'merge the',
        words(o.query),
        'blocks',
        onDay(int(o.dayOffset, 0, 13), today),
        atText(o.at) && `(from the one at ${atText(o.at)})`,
        'into one',
      ])
    case 'batch_blocks': {
      const q = words(o.titleQuery)
      const tag = tagOf(o.tag)
      const after = hhmm(int(o.afterMin, 0, 1439))
      const before = hhmm(int(o.beforeMin, 1, 1440))
      const who = join([
        q ? `the ${q}${tag ? ` ${tag}` : ''} blocks` : tag ? `your ${tag} blocks` : 'the blocks',
        onDay(int(o.dayOffset, 0, 13), today),
        after && before
          ? `that start between ${after} and ${before}`
          : after
            ? `that start after ${after}`
            : before && `that start before ${before}`,
      ])
      const by = int(o.deltaMin, -720, 720) ?? 0
      const what =
        o.op === 'shift'
          ? `shift ${who}${after || before ? ',' : ''} ${minutes(Math.abs(by))} ${by >= 0 ? 'later' : 'earlier'}`
          : o.op === 'move_to_day'
            ? `move ${who} to ${dayName(int(o.toDayOffset, 0, 13), today) || 'another day'}`
            : o.op === 'set_tag'
              ? `tag ${who} as ${tagOf(o.toTag) || 'another tag'}`
              : `change ${who}`
      const count = int(o.confirmCount, 1, 500)
      const yes =
        count != null || words(o.confirmToken)
          ? `, on your yes to ${join([count == null ? '' : `all ${count}`, words(o.confirmToken)])}`
          : ''
      return `${what}${scoped(o.scope)}${yes}`
    }
    case 'give_room':
      return join([
        'give your',
        ['deep', 'admin', 'health'].includes(o.focusClass as string) ? String(o.focusClass) : '',
        'blocks the room they take',
      ])
    case 'remove_blocks':
      return `${join([
        o.all === true ? `remove every ${words(o.query) || ''} block`.replace('  ', ' ') : 'remove',
        o.all === true ? atText(o.at) && `(from the one at ${atText(o.at)})` : target(o),
        onDay(
          typeof o.dayOffset === 'number' &&
            Number.isInteger(o.dayOffset) &&
            o.dayOffset >= 0 &&
            o.dayOffset <= 13
            ? o.dayOffset
            : undefined,
          today
        ),
      ])}${scoped(o.scope)}`
    case 'clear_blocks': {
      const scope = o.scope
      const what =
        scope === 'today' || scope === 'tomorrow'
          ? `${scope}'s`
          : scope === 'week'
            ? "the week's"
            : 'all upcoming'
      return `clear ${what} open blocks`
    }
    case 'remember': {
      /* word for word, as the rule would be kept: a rule steers every later plan */
      const match = String(o.match ?? '').trim()
      const known = PREF_KINDS.includes(o.kind as PrefKind)
      const kind = known ? (o.kind as PrefKind) : 'fact'
      if (o.op === 'forget')
        return known ? `let go of the ${kind} rule "${match}"` : `let go of every rule "${match}"`
      const value = String(o.value ?? '').trim()
      const spec = normalizeSpec(kind, o.spec, value)
      const set = spec ? specText(spec) : ''
      return join(
        [
          `keep the rule "${match}: ${value || set}" (${kind})`,
          value && set && set !== value ? `set as ${set}` : '',
          words(o.stated) && `in the words ${words(o.stated)}`,
        ],
        ', '
      )
    }
    case 'undo_last_action':
      return 'take back the last change'
    case 'propose_day':
      return join(['set', dayName(clampInt(o.dayOffset, 0, 6, 0), today), 'from its shapes'])
    default:
      /* a tool this list does not know yet: its name and every field, as sent */
      return join([
        name.replace(/_/g, ' '),
        Object.entries(o)
          .map(([k, v]) => `${k} ${JSON.stringify(v)}`)
          .join(', '),
      ])
  }
}

/** The offer's line in the chat, above its two chips. */
export function offerBody(line: string): string {
  return `I can ${line}. This turn read the web, so the change waits for your tap.`
}

/** The line after the owner's taps on one offer: what changed the week, and
    the executor's own words for a change outside it (a rule) or one the week
    has moved past. `undo`: a tap left a change "undo that" takes back. `taps`:
    how many calls the line answers for; each is its own undo step, newest first. */
export function offerDone(changed: string[], undo: boolean, said: string[], taps = 1): string {
  const named =
    changed.length > 1 ? `${changed.slice(0, -1).join(', ')}, ${changed.at(-1)}` : changed[0]
  const back = taps > 1 ? 'takes them back one at a time, newest first' : 'takes it back'
  return [changed.length ? `Done: ${named}.` : '', ...said, undo ? `"undo that" ${back}.` : '']
    .filter(Boolean)
    .join(' ')
}

/** What the model reads in place of the change: the offer is on screen. */
export function offeredResult(line: string): string {
  return `Offered to the owner: ${line}. This turn read the web, so this change waits on screen for their tap on "do it". Say in one short line that it is there.`
}

/** The run, gated: a change after a search is offered; anything else runs. In a
    searched turn, offer_choices' chips say their own label when tapped, so the
    owner sends what they see. Returns null when the call runs as usual. */
export function gate(
  name: string,
  input: unknown,
  exec: ToolExecutor
): { offered: string } | { input: unknown } | null {
  if (!exec.searched?.()) return null
  /* task 78 (m7): a clear with no scope it reads clears nothing and asks
     which, so it runs: an offer's line would name a clear the tap never makes */
  if (
    name === 'clear_blocks' &&
    !CLEAR_SCOPES.includes((input as { scope?: unknown })?.scope as never)
  )
    return null
  if (changesSomething(name, input)) {
    const line = offerLine(name, input, exec.today?.())
    exec.offer?.({ name, input, line, body: offerBody(line) })
    return { offered: offeredResult(line) }
  }
  if (name === 'offer_choices' && isRecord(input) && Array.isArray(input.options))
    return {
      input: {
        ...input,
        options: input.options.map((c) => (isRecord(c) ? { label: c.label, reply: c.label } : c)),
      },
    }
  return null
}

/* ── the key route: a search, as the provider's stream reports it ────────── */

type StreamPart = { type: string; providerExecuted?: boolean }

/** A stream part that means the turn has read the web: a source, or a call or
    result of a tool the provider ran (its search). One test for both streams it
    reads: the provider's own (searchWatch below, where the search's call comes
    first and carries the flag) and the SDK's full stream (aiAdapter), where
    MEW's own tools' results pass too, unflagged. */
export const isWebPart = (part: StreamPart): boolean =>
  part.type === 'source' ||
  ((part.type === 'tool-call' || part.type === 'tool-result') && part.providerExecuted === true)

/** A model middleware that calls `onSearch` as a web part passes, before the SDK's
    tool runner sees the parts after it: a change the model calls after a search,
    in the same step or a later one, finds the turn already marked. */
export function searchWatch(onSearch: () => void): LanguageModelMiddleware {
  return {
    wrapStream: async ({ doStream }) => {
      const out = await doStream()
      return {
        ...out,
        stream: out.stream.pipeThrough(
          new TransformStream({
            transform(part, controller) {
              if (isWebPart(part as StreamPart)) onSearch()
              controller.enqueue(part)
            },
          })
        ),
      }
    },
  }
}
