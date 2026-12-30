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
import { PREF_KINDS, type PrefKind } from '../../domain/types'
import { normalizeSpec, specValueText } from '../../domain/planPrefs'

/** The tools that change nothing: reads, and the chat-only offers whose pick is
    the owner's own tap. Every other tool changes the week, the inbox, memory or
    settings, so a new tool is offered after a search until it is listed here. */
const LEAVES_AS_IS = new Set([
  'find_slot',
  'suggest_slots',
  'get_planning_context',
  'analyze_day',
  'query_brain',
  'list_blocks',
  'offer_choices',
  'propose_scenarios',
])

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Whether this call changes the week, the inbox, memory or settings. propose_day
    sets the day only with apply: true; without it, it posts a proposal. */
export function changesSomething(name: string, input: unknown): boolean {
  if (name === 'propose_day') return isRecord(input) && input.apply === true
  return !LEAVES_AS_IS.has(name)
}

const text = (v: unknown, max = 80): string => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}
const quoted = (v: unknown) => {
  const s = text(v)
  return s ? `"${s}"` : ''
}
const hhmm = (v: unknown): string => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1440) return ''
  const m = Math.floor(v)
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
}
const day = (v: unknown): string =>
  typeof v !== 'number' || !Number.isInteger(v)
    ? ''
    : v === 0
      ? 'today'
      : v === 1
        ? 'tomorrow'
        : `in ${v} days`
const join = (parts: string[]) => parts.filter(Boolean).join(' ')
/** "to tomorrow 9:00", or nothing when the call names no target */
const to = (...parts: string[]) => {
  const target = join(parts)
  return target ? `to ${target}` : ''
}

/** The change in one line, from the call itself, as the owner reads it in the
    offer: "clear the open blocks of the week", "keep the rule "gym: starts 07:00"".
    A rule is named word for word, as runTool would keep it. */
export function offerLine(name: string, input: unknown): string {
  const o = isRecord(input) ? input : {}
  switch (name) {
    case 'plan_blocks': {
      const places = Array.isArray(o.places) ? o.places.filter(isRecord) : []
      const titles = places.map((p) => quoted(p.title)).filter(Boolean)
      const frees = Array.isArray(o.frees) ? o.frees.length : 0
      const placing = titles.length
        ? `place ${titles.slice(0, 3).join(', ')}${titles.length > 3 ? ` and ${titles.length - 3} more` : ''}`
        : ''
      const freeing = frees
        ? `free ${frees === 1 ? 'one stretch' : `${frees} stretches`} of time`
        : ''
      return [placing, freeing].filter(Boolean).join(', and ') || 'place blocks in your week'
    }
    case 'complete_task':
      return join(['mark', quoted(o.query) || 'a block', 'done'])
    case 'move_task':
      return join([
        'move',
        quoted(o.query) || 'a block',
        to(day(o.toDayOffset), hhmm(o.toStartMin)),
      ])
    case 'move_relative': {
      const how =
        o.direction === 'earlier' || o.direction === 'later'
          ? `${typeof o.amountMin === 'number' ? o.amountMin : 30} minutes ${o.direction}`
          : o.direction === 'next_day'
            ? 'to the next day'
            : 'to the next clear slot'
      return join(['move', quoted(o.query) || 'a block', how])
    }
    case 'capture_intention':
      return join(['add', quoted(o.title) || 'a note', 'to your inbox'])
    case 'edit_block': {
      const what = quoted(o.query) || 'a block'
      const title = quoted(o.title)
      const at = hhmm(o.startMin)
      return title
        ? join(['rename', what, 'to', title])
        : at
          ? join(['start', what, 'at', at])
          : join(['change', what])
    }
    case 'resize_block': {
      const what = quoted(o.query) || 'a block'
      const by = typeof o.deltaMin === 'number' && o.deltaMin !== 0 ? o.deltaMin : 0
      return typeof o.durationMin === 'number'
        ? join(['make', what, `${Math.round(o.durationMin)} minutes long`])
        : by
          ? join([
              'make',
              what,
              `${Math.abs(Math.round(by))} minutes`,
              by > 0 ? 'longer' : 'shorter',
            ])
          : join(['resize', what])
    }
    case 'duplicate_block':
      return join([
        'copy',
        quoted(o.query) || 'a block',
        to(day(o.toDayOffset), hhmm(o.toStartMin)),
      ])
    case 'split_block':
      return join(['split', quoted(o.query) || 'a block'])
    case 'merge_blocks':
      return join(['merge the', quoted(o.query) || '', 'blocks into one'])
    case 'batch_blocks': {
      const who = join([
        text(o.titleQuery)
          ? `the ${quoted(o.titleQuery)} blocks`
          : text(o.tag)
            ? `your ${text(o.tag)} blocks`
            : 'several blocks',
        day(o.dayOffset),
      ])
      const by = typeof o.deltaMin === 'number' ? Math.round(o.deltaMin) : 0
      return o.op === 'shift' && by
        ? `shift ${who} ${Math.abs(by)} minutes ${by > 0 ? 'later' : 'earlier'}`
        : o.op === 'move_to_day'
          ? join(['move', who, to(day(o.toDayOffset) || 'another day')])
          : o.op === 'set_tag'
            ? join(['tag', who, text(o.toTag)])
            : `change ${who}`
    }
    case 'give_room':
      return join(['give your', text(o.focusClass), 'blocks the room they take'])
    case 'remove_blocks':
      return o.all === true
        ? join(['remove every', quoted(o.query) || '', 'block'])
        : join(['remove', quoted(o.query) || 'a block'])
    case 'clear_blocks': {
      const scope = text(o.scope)
      const what =
        scope === 'today' || scope === 'tomorrow'
          ? `${scope}'s`
          : scope === 'week'
            ? "the week's"
            : 'every upcoming'
      return `clear ${what} open blocks`
    }
    case 'remember': {
      /* word for word, as the rule would be kept: a rule steers every later plan */
      const match = String(o.match ?? '').trim()
      if (o.op === 'forget') return `let go of the rule "${match}"`
      const kind = PREF_KINDS.includes(o.kind as PrefKind) ? (o.kind as PrefKind) : 'fact'
      const value = String(o.value ?? '').trim()
      const spec = normalizeSpec(kind, o.spec, value)
      return `keep the rule "${match}: ${value || (spec ? specValueText(spec) : '')}"`
    }
    case 'undo_last_action':
      return 'take back the last change'
    case 'propose_day':
      return join(['set', day(o.dayOffset) || 'the day', 'from its shapes'])
    default:
      return join([name.replace(/_/g, ' '), quoted(o.query ?? o.title)])
  }
}

/** The offer's line in the chat, above its two chips. */
export function offerBody(line: string): string {
  return `I can ${line}. This turn read the web, so the change waits for your tap.`
}

/** The line after the owner's tap: what changed the week, or the executor's own
    words for a change outside it (a rule). */
export function offerDone(changed: string[], undo: boolean, said: string): string {
  if (!changed.length) return said
  const named =
    changed.length > 1 ? `${changed.slice(0, -1).join(', ')}, ${changed.at(-1)}` : changed[0]
  return `Done: ${named}.${undo ? ' "undo that" takes it back.' : ''}`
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
  if (changesSomething(name, input)) {
    const line = offerLine(name, input)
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

/** A part of the provider's own stream that means the turn has read the web: a
    tool the provider ran (its search), that tool's result, or a source. */
export const isWebPart = (part: StreamPart): boolean =>
  part.type === 'source' ||
  part.type === 'tool-result' ||
  (part.type === 'tool-call' && part.providerExecuted === true)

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
