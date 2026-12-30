/* SEC 3 (task 115): the owner's tap on what a turn that read the web offered. It rides
   the tools chunk: an offer is born from a model turn, which loaded the chunk, and a
   stored offer's first tap after a reload brings it through the store's first-use
   loader. The store lends a small host (its chat, an executor, the week's mark and
   the undo step around each call); everything here is reached only from a tap. */

import { choicesActive } from '../../domain/choices'
import type { ChatMessage } from '../../domain/types'
import { CHOICES_POSTED } from './choicesPosted'
import type { ToolExecutor } from './types'
import { offerDone } from './webGate'

export interface OfferHost {
  /** the chat as it stands */
  chat(): ChatMessage[]
  /** mark these chips of one message taken, and keep the message */
  pick(msgId: string, ids: Set<string>): void
  /** after the run: what each taken line whose change was not made shows */
  settle(msgId: string, results: Map<string, 'asked' | 'unchanged'>): void
  /** take rows out of the chat and out of storage */
  drop(ids: string[]): void
  /** post one of MEW's lines */
  say(line: string): void
  /** a fresh executor for one call */
  executor(): ToolExecutor
  /** the week as it stands, and what changed since a mark, in the owner's words */
  mark(): unknown
  since(mark: unknown): string[]
  /** the week as an offer message found it (this session's offers only) */
  offeredOn(msgId: string): unknown
  /** one call as its own undo step: whether "undo that" takes it back */
  step<T>(run: () => Promise<T>): Promise<{ out: T; undoable: boolean }>
  undoWouldAct(): boolean
}

/** what the tap needs of the tools module (tools.ts passes its own) */
export interface OfferTools {
  runTool(name: string, input: unknown, exec: ToolExecutor): Promise<string>
  callLacks(name: string, input: unknown): boolean
}

const OFFER_ALL = 'offer-all-'
/* the executor's methods the gate asks, which do no work of their own */
const GATE_ONLY = new Set<string | symbol>(['searched', 'markSearched', 'offer', 'today'])
/* the line for a tap whose call lacks a detail: what runTool wrote for the model
   stays with the model (B4) */
const OFFER_INCOMPLETE =
  "That change is missing a detail it needs, so the week stays as it is. Say it in your own words and I'll make it."

/** A tap on one offer message: a line's "do it", or "do all N". The chips it takes
    are marked first (the last line taken, or "do all", settles the message), then
    each call runs in turn as its own undo step, and one line answers for them. A
    line keeps its ✓ only when its change was made; one that asked first, or that
    left the week as it was, says so instead (T1). */
export async function tapOffer(
  host: OfferHost,
  tools: OfferTools,
  msgId: string,
  choiceId: string
): Promise<void> {
  const now = host.chat().find((m) => m.id === msgId)
  if (!now || !choicesActive(host.chat(), now)) return
  const choice = now.choices!.find((c) => c.id === choiceId)
  /* a second tap on the same line while the tools loaded: taken already */
  if (!choice || choice.picked) return
  const lines = now.choices!.filter((c) => c.appliesTool)
  const taps = choice.appliesTool ? [choice] : lines.filter((c) => !c.picked)
  const done = new Set([choiceId, ...taps.map((c) => c.id)])
  for (const c of lines) if (c.picked) done.add(c.id)
  if (lines.every((c) => done.has(c.id)))
    for (const c of now.choices!) if (c.id.startsWith(OFFER_ALL)) done.add(c.id)
  host.pick(msgId, done)

  const changed: string[] = []
  const said: string[] = []
  const results = new Map<string, 'asked' | 'unchanged'>()
  let undoable = false
  for (const c of taps) {
    const r = await runOne(host, tools, c.appliesTool!, host.offeredOn(msgId))
    changed.push(...r.changed)
    if (r.said) said.push(r.said)
    if (r.result) results.set(c.id, r.result)
    undoable ||= r.undoable
  }
  if (results.size) host.settle(msgId, results)
  const line = offerDone(changed, undoable && host.undoWouldAct(), said, taps.length)
  if (line) host.say(line)
}

/** One offered call, through a watched executor: what changed, the executor's own
    words when they are the answer, and whether undo takes it back. */
async function runOne(
  host: OfferHost,
  tools: OfferTools,
  call: { name: string; input: unknown },
  offeredOn: unknown
): Promise<{
  changed: string[]
  said: string
  undoable: boolean
  result?: 'asked' | 'unchanged'
}> {
  const mark = host.mark()
  const rows = new Set(host.chat().map((m) => m.id))
  /* whether the call reached the executor's work at all (the gate's own questions
     aside): runTool answers a call it cannot run in words for the model */
  let reached = false
  const exec = host.executor()
  const watched = new Proxy(exec, {
    get(target, key, recv) {
      /* SEC 5b (task 163): a tap is the owner's act, and its words are the owner's
         to read, so the model's door (forModel) stays shut here: what the tap says
         names an event as written, and the door is no reach into the work */
      if (key === 'forModel') return undefined
      const v = Reflect.get(target, key, recv) as unknown
      return typeof v === 'function' && !GATE_ONLY.has(key)
        ? (...args: unknown[]) => {
            reached = true
            return (v as (...a: unknown[]) => unknown).apply(target, args)
          }
        : v
    },
  })
  const { out: said, undoable } = await host.step(() =>
    tools.runTool(call.name, call.input, watched)
  )
  const changed = host.since(mark)
  const added = host.chat().filter((m) => !rows.has(m.id))
  /* B4: an ask the change put on screen speaks for itself; the model's words stay
     with the model */
  const quiet = changed.length || said.startsWith(CHOICES_POSTED) ? '' : said
  if (changed.length || undoable) return { changed, said: quiet, undoable }
  if (added.some((m) => m.role !== 'tool'))
    return { changed, said: quiet, undoable, result: 'asked' }
  /* B3: the tap did nothing. Its card goes, and the line says why: the call lacks
     a detail, the week has moved on since the offer, or the executor's own reason */
  if (added.length) host.drop(added.map((m) => m.id))
  const since = offeredOn ? host.since(offeredOn) : []
  const named =
    since.length > 3
      ? `${since.slice(0, 3).join(', ')} and ${since.length - 3} more`
      : since.join(', ')
  return {
    changed,
    said:
      !reached || tools.callLacks(call.name, call.input)
        ? OFFER_INCOMPLETE
        : since.length
          ? `That change was for the week as it stood then, and since then ${named}, so everything stays as it is.`
          : said,
    undoable,
    result: 'unchanged',
  }
}
