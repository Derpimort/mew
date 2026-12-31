/* The deterministic floor — no key, no network, no model. Talk-to-schedule
   still works through the grammar in domain/parse.ts; replies are templated.
   Ollama shares runIntent() so a weak local model gets the same composer. */

import { consoleSummary } from '../../domain/console'
import { evidenceAnswer } from '../../domain/evidence'
import { insightsCard } from '../../domain/insights'
import { ritualTasks } from '../../domain/nudges/weekly'
import { parseCommand as ruleParse } from '../../domain/parse'
import { normalizeRrule } from '../../domain/recurrence'
import { parseSplitAsk, type SplitAsk } from '../../domain/rescue'
import { planGoesToPicker } from '../../domain/scenarios'
import { RITUAL_ASK } from '../../domain/chipEffect' // #94: one home with the chip resolver
import { parseWeekAsk } from '../../domain/weekAsk'
import { addDaysKey, fmtDowLong, weekdayOffset } from '../../domain/time'
import {
  CLEAR_SCOPES,
  PREF_KINDS,
  type ClearScope,
  type PlanMode,
  type PrefKind,
  type ScheduleIntent,
  type Tag,
} from '../../domain/types'
import { budgetSpecOf, movedOrder, priorityOrder } from '../../domain/planPrefs'
import { rulesLines } from '../../domain/rulesSummary'
import { seriesNamed } from '../../domain/seriesNamed'
import { CHOICES_POSTED } from './choicesPosted'
import { CONNECT_TAIL, after as readAfter, readLine } from './lineReads'
import { ownerView } from './modelNotes'
import { clampInt, optInt, parseListDay } from './ruleArgs'
import type { ChatTurn, ModelPort, ProposeWeekArgs, ToolExecutor, WeekContext } from './types'

/* "what do you know about me?" (#330) — the memory console, spoken. The
   SAME domain presenter the Settings console renders (store threads it in as
   knownLines), so keyless the reply and the card are one summary. Task 256:
   the series the owner made join it here, one line of blocks that repeat
   (the card shows none), so a series alone is known too */
const knownReply = (ctx: WeekContext) => {
  const series = seriesNamed(ctx.blocks ?? [], ctx.todayKey)
  const lines =
    ctx.knownConsole && series.length
      ? consoleSummary({ ...ctx.knownConsole, series, empty: false })
      : ctx.knownLines
  return lines?.length
    ? lines.join('\n')
    : `still getting to know you — I'll pick things up as we go.`
}

/* task 107: "what are my rules" — the standing rules by kind, each as the
   memory console words it, then the series the owner made (task 256),
   then the rules MEW learned and the owner confirmed */
const rulesReply = (ctx: WeekContext) => {
  const lines = rulesLines(
    ctx.prefs ?? [],
    ctx.learnedRules ?? [],
    seriesNamed(ctx.blocks ?? [], ctx.todayKey)
  )
  return lines.length
    ? lines.join('\n')
    : `Your rulebook is ready for its first rule. Tell me one like "remember that paperwork is always at 20:30" and I'll keep it.`
}

const CHAT_REPLIES: [RegExp, (ctx: WeekContext) => string][] = [
  /* placed ahead of the generic "what do you know" line so the about-me ask wins */
  [
    /what (?:do you|does mew|have you|did you) (?:know|learned?|remember|picked? ?up)\b[^?.!]*\babout (?:me|my)\b/i,
    knownReply,
  ],
  /* task 86: "what are my rules …" with more words after it; task 107
     reads the rules by kind, as the parse's "what are my rules" does */
  [/^what(?:'s|\s+is|\s+are)\s+(?:all\s+)?my\s+(?:standing\s+)?rules\b/i, rulesReply],
  [
    /how('s| is| does| did| was) (my |the )?(week|day|today)|what (do you|does mew) know|insights?|patterns?/i,
    (ctx) =>
      ctx.insightLines.length
        ? `Here's what your history says: ${ctx.insightLines.join('; ')}.`
        : `Flip to Week for the honest picture. Give me a few days of history and I'll start right-sizing with your own numbers.`,
  ],
  [/thank/i, () => `Anytime. Mewing away.`],
  [
    /^(hi|hey|hello|yo|good (morning|afternoon|evening))\b/i,
    (ctx) =>
      `Hey. ${ctx.mewsToday > 0 ? `${ctx.mewsToday} mew${ctx.mewsToday === 1 ? '' : 's'} in already — ` : ''}what should the week hold?`,
  ],
  [/^(ok(ay)?|cool|nice|great|good)\b/i, () => `Good. Mewing away.`],
]

/** A tool result that already posted its own chips (#254 · offer_choices,
    #334 · which-block / done-block confirm) leads with CHOICES_POSTED: for the
    keyless floor the chips ARE the reply, so yield nothing. One helper, every
    tool that can ask, so no path leaks the sentinel into chat as prose. */
function quietIfChoices(out: string): string {
  return out.startsWith(CHOICES_POSTED) ? '' : out
}

/** Apply a parsed intent through the executor; returns the reply text (a
    promise for the one intent whose executor loads code first: proposeDay).
    Shared by the rules and Ollama adapters. */
export function runIntent(
  intent: ScheduleIntent,
  exec: ToolExecutor,
  ctx: WeekContext,
  rawText: string,
  planMode: PlanMode = 'auto'
): string | Promise<string> {
  switch (intent.kind) {
    case 'plan': {
      /* task 73's split of two known titles is read before this, with the
         floor's other line reads (lineReads.ts, task 144) */
      const places = intent.places ?? []
      const frees = intent.frees ?? []
      /* task 161 (round 2): a series read from "every …" is offered before it
         is made (offer-then-confirm): one chip makes it, the other holds its
         first day alone; the rest of the line goes in as it would */
      const offered = places.filter((p) => p.offer)
      if (offered.length) {
        const rest = places.filter((p) => !p.offer)
        for (const p of offered)
          exec.offerChoices({ prompt: p.offer!.prompt, options: [p.offer!.series, p.offer!.once] })
        return rest.length || frees.length
          ? runIntent({ ...intent, places: rest }, exec, ctx, rawText, planMode)
          : ''
      }
      /* plan mode's keyless gear (#293): a braindump of separate, un-pinned
         items goes through the scenario picker instead of the one-pass place
         (domain/scenarios.ts planGoesToPicker, the rule the option preview
         reads too) */
      if (planGoesToPicker(places, frees.length, planMode)) {
        const out = exec.proposeScenarios({
          prompt: '',
          tasks: places.map((p) => ({
            title: p.title,
            tag: p.tag,
            durationMin: p.durationMin,
            due: p.due,
          })),
        })
        /* the executor may have posted the picker (#254 pattern): its result
           then addresses a model — the floor stays quiet, the cards ARE the
           reply. A fall-through line (single shape, nothing fits) speaks. */
        return quietIfChoices(out)
      }
      /* #116: an ask that no longer fits today posts its tomorrow offer as chips;
         the floor stays quiet then, the chips ARE the reply */
      const out = quietIfChoices(
        exec.plan({
          places: places.map((p) => ({
            title: p.title,
            tag: p.tag,
            dayOffset: p.dayOffset ?? 0,
            startMin: p.startMin,
            // #323: the deterministic parser only ever reads a time the user typed
            // ("dinner at 6") — never a reshape — so an explicit time here is stated
            startStated: p.startMin != null || undefined,
            durationMin: p.durationMin,
            // #322: same logic for length — a parsed duration is always the user's
            // own words, so it's stated (and stated word wins: never auto-padded)
            durationStated: p.durationMin != null || undefined,
            protected: p.protected,
            attention: p.attention,
            due: p.due,
            rrule: p.rrule,
            window: p.window,
            afterDinner: p.afterDinner,
            aWeekOn: p.aWeekOn,
            fresh: p.fresh,
            halfDay: p.halfDay,
            continues: p.continues,
            dated: p.dated,
            oneDay: p.oneDay,
            standing: p.standing,
          })),
          frees: frees.map((f) => ({
            dayOffset: /^\d+$/.test(f.dayKey) ? Number(f.dayKey) : 0,
            startMin: f.startMin,
            endMin: f.endMin,
            ...(f.part ? { part: f.part } : {}),
          })),
          ...(intent.left ? { left: intent.left } : {}),
        })
      )
      /* "every month": held once, and the line says how a series is made */
      const once = places
        .filter((p) => p.repeatOnce)
        .map(
          (p) =>
            ` ${p.title.charAt(0).toUpperCase()}${p.title.slice(1)} is held once: a repeat by the day or the week ("every Monday", "every day") sets up a series.`
        )
      return once.length && out ? `${out}${once.join('')}` : out
    }
    case 'complete':
      /* an ambiguous name (#334) posts chips and returns CHOICES_POSTED — the
         floor then stays quiet, the chips ARE the reply (the remove precedent) */
      return quietIfChoices(exec.complete({ query: intent.query ?? '', at: intent.at }))
    case 'uncomplete':
      /* task 88: the done block named opens again, with its receipt */
      return quietIfChoices(
        exec.uncomplete?.({
          query: intent.query ?? '',
          at: intent.at,
          fromDayOffset: intent.fromDayOffset, // finding B: a day of this week pins which
        }) ?? ''
      )
    case 'move':
      return quietIfChoices(
        exec.move({
          query: intent.query ?? '',
          toDayOffset:
            intent.toDayKey != null && /^\d+$/.test(intent.toDayKey)
              ? Number(intent.toDayKey)
              : undefined,
          toStartMin: intent.toStartMin,
          ...(intent.bareHour ? { bareHour: true } : {}),
          morningStartMin: intent.morningStartMin,
          relStartMin: intent.relStartMin, // #320: a relative shift ("30 min earlier")
          at: intent.at, // #334: the target block's current start, pinning which of several
          // #49 allowOverlap is model-only — the keyless floor never grants one, so it is
          // absent rather than passed as undefined; the executor's default stands either way
          fromDayOffset: intent.fromDayOffset, // #160: a day the ask named pins WHICH block moves
          ...(intent.orCapture ? { orCapture: intent.orCapture } : {}),
          // task 161: the scope word a move on a series carried
          ...(intent.seriesScope ? { scope: intent.seriesScope } : {}),
        })
      )
    case 'capture':
      /* task 86: "make it a to-do": the rule those words were kept as (a
         note, an order said bare) goes as they go to the inbox, one step */
      if (intent.letGo) return exec.ruleToTodo({ title: intent.title ?? '', rule: intent.letGo })
      return exec.capture(intent.title ?? '')
    case 'undo':
      /* #118: the same undo the keyed model calls — never a capture */
      return exec.undoLast()
    case 'clear':
      return exec.clear(intent.scope ?? 'upcoming')
    case 'swap':
      return quietIfChoices(
        exec.swap({
          ...(intent.swap ?? { first: '', second: '' }),
          ...(intent.seriesScope === 'this' ? { scope: 'this' } : {}),
          ...(intent.orCapture ? { orCapture: intent.orCapture } : {}),
        })
      )
    case 'silence':
      return exec.silence()
    case 'edit':
      // #343: a scope word ("just this one", "from now on") the parser lifted off
      // rides through; absent on a series block, the executor asks with chips.
      return quietIfChoices(
        exec.edit({
          query: intent.query ?? '',
          patch: intent.edit ?? {},
          at: intent.at,
          scope: intent.seriesScope,
        })
      )
    case 'resize':
      /* #335: a duration-only change keeping the start — routes through the same
         executor edit path, so an ambiguous name or a series block asks with
         chips (CHOICES_POSTED) exactly as edit does. */
      return quietIfChoices(
        exec.resize({
          query: intent.query ?? '',
          resize: intent.resize ?? {},
          at: intent.at,
          scope: intent.seriesScope,
        })
      )
    case 'duplicate':
      /* #335: copy to another day/time — an ambiguous source name asks with
         chips; the keyless floor stays quiet and the chips ARE the reply. */
      return quietIfChoices(
        exec.duplicate({ query: intent.query ?? '', ...(intent.duplicate ?? {}), at: intent.at })
      )
    case 'split': {
      /* A gap split or a split in two reaches the same executor as the rescue
         chip, so an ambiguous name or a series asks with chips exactly as edit
         does. */
      const sp = intent.split ?? {}
      const around = sp.into
        ? undefined
        : sp.gapStartMin != null && sp.gapEndMin != null
          ? { startMin: sp.gapStartMin, endMin: sp.gapEndMin }
          : { query: sp.aroundQuery ?? '', ...(sp.aroundAt ? { at: sp.aroundAt } : {}) }
      return quietIfChoices(
        exec.split({
          query: intent.query ?? '',
          ...(sp.into ? { into: sp.into } : around ? { around } : {}),
          at: intent.at,
          tailMin: sp.tailMin,
          restApproved: sp.restApproved,
          dayOffset: sp.dayOffset,
          scope: intent.seriesScope,
          ...(intent.orCapture ? { orCapture: intent.orCapture } : {}),
        })
      )
    }
    case 'relmove':
      /* #335: a relative nudge (earlier/later/next_day/next_free) — same chip
         behavior on an ambiguous name as a move. */
      return quietIfChoices(
        exec.relativeMove({
          query: intent.query ?? '',
          direction: intent.relmove?.direction ?? 'later',
          amountMin: intent.relmove?.amountMin,
          at: intent.at,
        })
      )
    case 'batch': {
      /* #75: a wide batch posts its confirm as chips — the floor stays quiet,
         the chips ARE the reply; a yes re-asks with the count it named */
      const bt = intent.batch
      if (!bt) return `which blocks, and what change? Name them both`
      if (bt.op === 'setTag' && !bt.toTag)
        return `which tag should they take? Say it (work, private, health or rest)`
      const op =
        bt.op === 'shift'
          ? { kind: 'shift' as const, deltaMin: bt.deltaMin ?? 0 }
          : bt.op === 'setTag'
            ? { kind: 'setTag' as const, tag: bt.toTag! } // #75 slice 2: a retag
            : { kind: 'moveToDay' as const, toDayOffset: bt.toDayOffset ?? 0 }
      return quietIfChoices(
        exec.batch({
          selector: {
            dayOffset: bt.dayOffset,
            afterMin: bt.afterMin,
            beforeMin: bt.beforeMin,
            tag: bt.tag,
            titleQuery: bt.titleQuery,
          },
          op,
          confirmCount: bt.confirmCount,
          confirmToken: bt.confirmToken,
          /* #75 slice 3: the scope word a chip re-issued ("just this one") */
          scope: intent.seriesScope,
        })
      )
    }
    case 'merge':
      /* #74: join same-tag blocks on one day into one — the executor lands it
         over whatever holds time in the span, named, with the way back
         (PLANNER 1c), and says why when the parts are done, repeating or two
         different blocks */
      return exec.merge({
        query: intent.query ?? '',
        dayOffset: intent.merge?.dayOffset,
        at: intent.at,
      })
    case 'giveRoom':
      /* #322: the "give them room" chip — resize the just-placed blocks of one
         focus class up to how the kind really runs. Same executor the keyed
         give_room tool calls, so both floors answer the offer identically. */
      return exec.giveRoom(intent.focusClass ?? 'deep')
    case 'remember': {
      if (!intent.pref) return 'what should I remember? A rule needs a subject and a value'
      const out = intent.more?.length
        ? exec.rememberAll({ prefs: [intent.pref, ...intent.more] })
        : exec.remember(intent.pref)
      if (out.startsWith('I already hold ')) return out
      /* task 86: a line that may be a to-do after all is kept as the rule it
         reads as, with the to-do one tap away: (g) one that fits no kind, in
         the owner's words; (f) an order said bare ("taxes before april") */
      const todo = [
        {
          label: 'make it a to-do',
          reply: `make it a to-do: ${intent.pref.stated}`,
          family: 'todo' as const,
        },
      ]
      if (intent.note)
        return quietIfChoices(
          exec.offerChoices({
            prompt: `Kept in your words as a standing note: "${intent.pref.stated}". "undo that" takes it back.`,
            options: todo,
          })
        )
      if (!intent.plain || !out.startsWith('Remembered')) return out
      /* task 86: a rule said in plain talk, as MEW read it, with the way back */
      const said = `${out} "undo that" takes ${intent.more?.length ? 'both' : 'it'} back.`
      return intent.pref.kind === 'ordering'
        ? quietIfChoices(exec.offerChoices({ prompt: said, options: todo }))
        : said
    }
    case 'forget': {
      /* PLANNER slice 2: let a standing rule go (one undo step) */
      if (intent.forget) return exec.forget(intent.forget)
      /* task 73: a bare "forget that" asks which rule to let go, with the
         newest one a tap away, and keeps the words out of the inbox */
      const newest = ctx.prefs?.[0]
      if (!newest)
        /* the example works as typed: a window rule carries its length (ruling 5116) */
        return `Your standing rules are open for now. Once you set one ("lunch between 11:00 and 13:30 for 45-60 min"), "forget lunch" lets it go.`
      const ask = `forget ${newest.match}${newest.kind === 'priority' ? ' as a priority' : newest.kind === 'budget' ? ' budget' : ''}`
      return quietIfChoices(
        exec.offerChoices({
          prompt: `Which rule should I let go? The newest is ${newest.match}; "forget" with another rule's name lets that one go.`,
          options: [{ label: ask, reply: ask }],
        })
      )
    }
    case 'priorities': {
      /* PLANNER slice 2: show, set or move — a move reads today's ranking from
         the turn's rulebook and hands the executor the whole new order */
      const pr = intent.priorities ?? { op: 'show' as const }
      const current = priorityOrder(ctx.prefs ?? [])
      if (pr.op === 'set') {
        const out = exec.reorderPriorities({ order: pr.order, stated: rawText, wholeList: true })
        /* task 86: a ranked list said in plain talk carries the way back */
        return intent.plain && out.startsWith('Priorities set')
          ? `${out} "Undo that" puts them back as they were.`
          : out
      }
      if (pr.op === 'move') {
        /* a rank in words alone ("put dinner last") moves what is already
           ranked; anything else is offered, since it may be about the day */
        const ranked = current.some((m) => m.trim().toLowerCase() === pr.match.toLowerCase())
        /* task 73, act when asked: the move lands, and its receipt carries the
           way back; a rank said alone for something unranked ("put work
           first") also puts that way back one tap away */
        const out = exec.reorderPriorities({
          order: movedOrder(current, pr.match, pr.to),
          stated: rawText,
        })
        const moved = out.startsWith('Priorities set')
        const done = moved ? `${out} "Undo that" puts them back as they were.` : out
        return moved && pr.named === false && !ranked
          ? quietIfChoices(
              exec.offerChoices({
                prompt: done,
                options: [{ label: 'keep them as they were', reply: 'undo that' }],
              })
            )
          : done
      }
      return current.length
        ? `Your priorities, in order: ${current.map((m, i) => `${i + 1} ${m}`).join(' · ')}.`
        : `Your priorities are open. Say "priorities: fitness, paperwork, work" and I'll keep that order.`
    }
    case 'fit':
      /* PLANNER slice 3: "does today fit?" — the same fit check the model reads */
      return exec.planningContext({
        dayOffset: intent.fit?.dayOffset ?? 0,
        reply: intent.fit?.week ? 'week' : 'fit',
      })
    case 'proposeDay': {
      /* PLANNER slice 6: "plan my day" sets it; "propose today" offers it,
         and then the chips ARE the reply: the floor stays quiet on the
         model's CHOICES_POSTED line, as on every chip path. A braindump after
         the colon ("plan my day: paperwork 1h, call the bank, gym") goes in on
         the day in the same step, each task with the length or time it was
         given. */
      const dayOffset = intent.proposeDay?.dayOffset ?? 0
      const tasks = (intent.places ?? []).map((p) => ({
        title: p.title,
        tag: p.tag,
        dayOffset,
        startMin: p.startMin,
        startStated: p.startMin != null || undefined,
        durationMin: p.durationMin,
        durationStated: p.durationMin != null || undefined,
        protected: p.protected,
        /* task 90: "tonight: partner time" goes in the evening */
        ...(p.window ? { window: p.window } : {}),
      }))
      return exec
        .proposeDay({
          dayOffset,
          apply: intent.proposeDay?.apply === true,
          ...(tasks.length ? { places: tasks } : {}),
        })
        .then(quietIfChoices)
    }
    case 'budgets':
      /* PLANNER slice 3: "how is personal time this week?" — the ledger line.
         Task 102: one still short posts the line with its tap, which is the
         reply */
      return quietIfChoices(
        exec.planningContext({
          reply: 'budgets',
          ...(intent.budgets?.about ? { about: intent.budgets.about } : {}),
        })
      )
    case 'remove':
      /* the executor may have asked "which one?" as clickable chips (#254), or
         surfaced a done-block removal confirm (#334), or (with no scope on a
         series block) the this/following/series scope chips (#343) — the floor
         stays quiet and the chips/confirm message IS the reply. */
      return quietIfChoices(
        exec.remove({
          query: intent.query ?? '',
          ...(intent.remove ?? {}),
          ...(intent.seriesScope ? { scope: intent.seriesScope } : {}),
        })
      )
    case 'chat': {
      /* task 94: day-one help and corrections are working choices, not inbox
         items. Each help chip is an ask that already works keyless */
      if (intent.help) {
        const options = [
          { label: 'plan my day', reply: 'plan my day' },
          { label: "what's on today?", reply: "what's on today?" },
          { label: 'what are my rules?', reply: 'what are my rules?' },
          { label: 'keep a rule', reply: 'show me how to keep a rule' },
        ]
        if (ctx.undoOpen) options.push({ label: 'undo that', reply: 'undo that' })
        return quietIfChoices(
          exec.offerChoices({
            prompt:
              'I can plan your day, show today, read your rules, and keep a rule. Pick one to try it.',
            options,
          })
        )
      }
      if (intent.helpRule)
        return 'Tell me a rule like "remember that fitness takes 40 min" and I\'ll keep it.'
      if (intent.correction) {
        if (!ctx.undoOpen)
          return quietIfChoices(
            exec.offerChoices({
              prompt: 'Your week is as it stands. I can read today, or plan it with you.',
              options: [
                { label: "what's on today?", reply: "what's on today?" },
                { label: 'plan my day', reply: 'plan my day' },
              ],
            })
          )
        const options = [{ label: 'undo that', reply: 'undo that' }]
        if (intent.correction === 'day')
          options.push(
            { label: 'move it to tomorrow', reply: 'move it to tomorrow' },
            { label: 'pick a day', reply: 'pick a day' }
          )
        return quietIfChoices(
          exec.offerChoices({
            prompt:
              intent.correction === 'day'
                ? 'I can take back the last change, or move it to tomorrow.'
                : 'I can take back the last change.',
            options,
          })
        )
      }
      if (intent.pickDay) {
        const options = [1, 2, 3].map((offset) => {
          const key = addDaysKey(ctx.todayKey, offset)
          const label = offset === 1 ? 'tomorrow' : fmtDowLong(key).toLowerCase()
          return { label, reply: `move it to ${label}` }
        })
        return quietIfChoices(exec.offerChoices({ prompt: 'Which day should it be?', options }))
      }
      if (intent.reply) return intent.reply
      const hit = CHAT_REPLIES.find(([re]) => re.test(rawText))
      return hit
        ? hit[1](ctx)
        : `I can place that for you — try "block thursday morning for the deck", "move the deck to friday", or "done with the walk". ${CONNECT_TAIL}`
    }
    case 'insights': {
      /* read-only, keyless by construction: the same presenter the Settings
         card renders (#287) — one source, two skins, identical numbers. The
         executor is never touched; showing the science changes nothing. */
      const card = ctx.insights ? insightsCard(ctx.insights) : null
      return card
        ? [card.title, ...card.rows.map((r) => `${r.label}: ${r.value}`)].join('\n')
        : `still learning your week — check back friday`
    }
    case 'list':
      /* read-only sight (#333): the SAME itemized readout the keyed tool
         returns — one executor path, so keyless and keyed can't drift. The
         executor's listBlocks never mutates and never snapshots; the readout
         string is the reply the floor yields verbatim. */
      return exec.listBlocks({
        day: intent.list?.day ?? 0,
        tag: intent.list?.tag,
        ...(intent.list?.next ? { next: true } : {}),
        ...(intent.list?.at != null ? { at: intent.list.at } : {}),
        ...(intent.list?.progress ? { progress: true } : {}),
      })
    case 'rules':
      return rulesReply(ctx)
    case 'why':
      /* task 107: what placed a block, from the reason it keeps; the answer
         that offers a way back again posts it as its chip */
      return intent.why && exec.explainBlock
        ? quietIfChoices(exec.explainBlock(intent.why))
        : runIntent({ kind: 'chat' }, exec, ctx, rawText)
  }
}

/** Execute a rescue split ask (#286): "split the deck around 13:00-13:45, keep
    45m after". It runs the one split executor (#73) with the chip's exact
    numbers (the gap to vacate, the length to keep after it, the day), the same
    door a typed "split the deck around the 1pm call" and the keyed split_block
    tool use, so the three can never drift apart. The executor never places a
    second piece unless the first was found and split, and an ambiguous name or
    a series block posts chips (the floor stays quiet; the chips ARE the reply). */
export function runSplit(ask: SplitAsk, exec: ToolExecutor, now: Date): string {
  const dayOffset =
    ask.dayWord == null
      ? 0
      : ask.dayWord === 'tomorrow'
        ? 1
        : (weekdayOffset(ask.dayWord, now) ?? 0)
  /* a which-block chip re-asks with the target's time ("the Deck polish at 9:00") */
  const pinned = ask.query.match(/^(.+?)\s+at\s+(\d{1,2}:\d{2})$/)
  return quietIfChoices(
    exec.split({
      query: pinned ? pinned[1] : ask.query,
      around: { startMin: ask.gapStartMin, endMin: ask.gapEndMin },
      tailMin: ask.tailMin,
      dayOffset,
      ...(pinned ? { at: pinned[2] } : {}),
    })
  )
}

/* "plan my week" / "plan the week" — the weekly ritual's ask (#304), typed or
   via the Sunday chip — is RITUAL_ASK, kept in domain/chipEffect.ts so a picked
   ritual chip resolves by the same words (#94). Deliberately narrow: "plan my
   day" and every phrase carrying its own items stay with the grammar. */

/** The keyless ritual route (#304): skip the shaping questions (a floor has
    none to ask) and go straight to the picker with the standing defaults —
    open captures as the top-priority answers, time-default rules as the
    habits, deep-work anchors from the realistic best. Pure composition of the
    EXISTING propose tool: generation is read-only, the pick is the one apply,
    and best-hours alignment rides execProposeScenarios' own insights. The
    route ignores the planMode gear on purpose — that gear governs the
    braindump auto-offer; an explicit "plan my week" is the user choosing the
    picker. */
function runRitual(ctx: WeekContext, exec: ToolExecutor): string {
  const out = exec.proposeScenarios({
    prompt: '',
    tasks: ritualTasks({
      realisticBestH: ctx.realisticBestH,
      captures: ctx.openCaptures ?? [],
      prefs: ctx.prefs ?? [],
    }),
  })
  /* the picker posted (#254 pattern): the cards ARE the reply — stay quiet.
     A fall-through line (one shape, nothing fits) speaks. */
  return out.startsWith(CHOICES_POSTED) ? '' : out
}

/** Task 102: the week ask's route. The engine places what the owner asked
    and what their budgets still ask, and the picker it posts is the reply. A
    fall-through line (nothing to place) speaks. */
async function runWeek(ask: ProposeWeekArgs, exec: ToolExecutor): Promise<string> {
  const out = await exec.proposeWeek(ask)
  return out.startsWith(CHOICES_POSTED) ? '' : out
}

/** whether the owner has taught the planner anything the week engine
    places: a standing time with a length, a flexible piece, a float or a
    budget. A time with no length (a work stop) marks the day and is the
    ritual's to read. */
const shapesTheWeek = (prefs: WeekContext['prefs']) =>
  (prefs ?? []).some(
    (p) =>
      (p.spec?.t === 'anchor' && !!p.spec.durationMin) ||
      p.spec?.t === 'flex' ||
      p.spec?.t === 'float' ||
      /* a budget kept with words only places by its words (task 256) */
      !!budgetSpecOf(p)
  )

export function createRulesAdapter(now: () => Date, planMode: PlanMode = 'auto'): ModelPort {
  return {
    id: 'rules',
    async *converse(thread: ChatTurn[], ctx: WeekContext, exec: ToolExecutor) {
      const last = [...thread].reverse().find((t) => t.role === 'user')?.text ?? ''
      /* the rescue split ask (#286) carries every concrete number and rides
         ahead of the grammar — parse.ts has no single intent for shrink+place */
      const split = parseSplitAsk(last)
      if (split) {
        yield ownerView(runSplit(split, exec, now()))
        return
      }
      /* task 102: a week ask that names what goes in it ("plan my week:
         paperwork 4h, gaming 3 sessions", "plan fitness this week") */
      const week = parseWeekAsk(last)
      if (week) {
        yield ownerView(await runWeek(week, exec))
        return
      }
      /* the weekly ritual (#304) rides ahead of the grammar the same way —
         to the block clause, "plan my week" reads as placing "my week". An
         owner who taught the planner their week gets it from those rules and
         budgets (task 102); the ritual's defaults are for a week with none */
      if (RITUAL_ASK.test(last)) {
        yield ownerView(
          shapesTheWeek(ctx.prefs) ? await runWeek({ items: [] }, exec) : runRitual(ctx, exec)
        )
        return
      }
      /* task 144: the floor's own reads of a line. A choice between two
         times or a condition on a plain ask goes to the owner, and a line
         that says two things reads in its comma form. They ride this chunk
         with the grammar (PERF 8). */
      const read = readLine(last, now(), exec, ctx, (i, t) => runIntent(i, exec, ctx, t, planMode))
      if (read.reply != null) {
        yield ownerView(await read.reply)
        return
      }
      const intent = read.intent ?? ruleParse(last, now())
      /* a research question the grammar reads as plain chat ("is a 90-minute
         focus block better?") gets the evidence table's answer with its
         strength, and the papers ride along as the reply's sources
         (PLANNER 4). Anything the grammar can act on stays with the grammar. */
      if (intent.kind === 'chat' && !intent.reply) {
        const evidence = evidenceAnswer(last)
        if (evidence) {
          yield evidence.text
          yield { sources: evidence.sources }
          return
        }
      }
      /* the floor SPEAKS the tool result, so model-only notes stay out (#119) */
      /* task 144: a question left with the owner names the block it read,
         and a move of two titles moves each */
      yield ownerView(
        readAfter(intent, last, now(), exec, ctx) ??
          (await runIntent(intent, exec, ctx, last, planMode))
      )
    },
  }
}

/** Shared post-parse guard so a weak model can't produce an unusable intent. */
export function sanitizeIntent(raw: unknown): ScheduleIntent | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  const kind = o.kind
  if (kind === 'plan') {
    const places = Array.isArray(o.places) ? o.places : []
    const frees = Array.isArray(o.frees) ? o.frees : []
    const okPlaces = places
      .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
      .filter((p) => typeof p.title === 'string' && p.title.trim())
      .map((p) => ({
        title: String(p.title).trim(),
        tag: (['work', 'private', 'health', 'rest'] as const).includes(p.tag as never)
          ? (p.tag as 'work')
          : 'work',
        dayOffset: clampInt(p.dayOffset, 0, 13, 0),
        startMin: optInt(p.startMin, 0, 1439),
        durationMin: optInt(p.durationMin, 15, 600),
        protected: p.protected !== false,
        attention: p.attention === 'background' ? ('background' as const) : undefined,
        due: optInt(p.dueMin ?? p.due, 0, 1439),
        rrule: normalizeRrule(p.recurrence ?? p.rrule) ?? undefined,
      }))
    const okFrees = frees
      .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
      .map((f) => ({
        dayKey: String(clampInt(f.dayOffset, 0, 13, 0)),
        startMin: clampInt(f.startMin, 0, 1439, 13 * 60),
        endMin: clampInt(f.endMin, 0, 1439, 17 * 60),
        label: typeof f.label === 'string' ? f.label : 'kept free',
      }))
    if (!okPlaces.length && !okFrees.length) return null
    return { kind: 'plan', places: okPlaces, frees: okFrees }
  }
  const atOf = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  /* #343: a recurring-edit scope a weak model may hang on the intent — honored
     as-is for edit/remove, ignored elsewhere. */
  const scopeOf = (v: unknown): 'this' | 'following' | 'series' | undefined =>
    v === 'this' || v === 'following' || v === 'series' ? v : undefined
  if ((kind === 'complete' || kind === 'uncomplete') && typeof o.query === 'string')
    return { kind, query: o.query, ...(atOf(o.at) ? { at: atOf(o.at) } : {}) }
  if (kind === 'move' && typeof o.query === 'string')
    return {
      kind,
      query: o.query,
      toDayKey: o.toDayOffset != null ? String(clampInt(o.toDayOffset, 0, 13, 0)) : undefined,
      toStartMin: optInt(o.toStartMin, 0, 1439),
      ...(atOf(o.at) ? { at: atOf(o.at) } : {}),
    }
  if (kind === 'capture' && typeof o.title === 'string') return { kind, title: o.title }
  if (kind === 'undo') return { kind }
  if (kind === 'remove' && typeof o.query === 'string' && o.query.trim()) {
    const at = typeof o.at === 'string' && o.at.trim() ? o.at.trim() : undefined
    const all = o.all === true
    const scope = scopeOf(o.scope ?? o.seriesScope)
    return {
      kind,
      query: o.query,
      ...(at || all ? { remove: { at, all } } : {}),
      ...(scope ? { seriesScope: scope } : {}),
    }
  }
  if (kind === 'edit' && typeof o.query === 'string') {
    const e = (o.edit && typeof o.edit === 'object' ? o.edit : {}) as Record<string, unknown>
    const edit: NonNullable<ScheduleIntent['edit']> = {}
    const sm = optInt(e.startMin, 0, 1439)
    const em = optInt(e.endMin, 1, 1440)
    const dm = optInt(e.durationMin, 5, 720)
    if (sm != null) edit.startMin = sm
    if (em != null) edit.endMin = em
    if (dm != null) edit.durationMin = dm
    if (typeof e.title === 'string' && e.title.trim()) edit.title = e.title.trim()
    if (e.attention === 'background' || e.attention === 'focus') edit.attention = e.attention
    const due = optInt(e.dueMin ?? e.due, 0, 1439)
    if (due != null) edit.due = due
    if (!Object.keys(edit).length) return null
    const scope = scopeOf(o.scope ?? o.seriesScope)
    return {
      kind,
      query: o.query,
      edit,
      ...(atOf(o.at) ? { at: atOf(o.at) } : {}),
      ...(scope ? { seriesScope: scope } : {}),
    }
  }
  if (kind === 'resize' && typeof o.query === 'string' && o.query.trim()) {
    // #335: a duration-only change keeping the start — durationMin (absolute) or
    // deltaMin/relDurationMin (signed). No usable amount ⇒ drop (nothing to do).
    const r = (o.resize && typeof o.resize === 'object' ? o.resize : o) as Record<string, unknown>
    const durationMin = optInt(r.durationMin, 5, 720)
    const relDurationMin = optInt(r.relDurationMin ?? r.deltaMin, -600, 600)
    if (durationMin == null && relDurationMin == null) return null
    const scope = scopeOf(o.scope ?? o.seriesScope)
    return {
      kind,
      query: o.query,
      resize: { durationMin, relDurationMin },
      ...(atOf(o.at) ? { at: atOf(o.at) } : {}),
      ...(scope ? { seriesScope: scope } : {}),
    }
  }
  if (kind === 'duplicate' && typeof o.query === 'string' && o.query.trim()) {
    // #335: copy the block; a loose model may nest the destination or hang it top-level.
    const d = (o.duplicate && typeof o.duplicate === 'object' ? o.duplicate : o) as Record<
      string,
      unknown
    >
    return {
      kind,
      query: o.query,
      duplicate: {
        toDayOffset: optInt(d.toDayOffset, 0, 13),
        toStartMin: optInt(d.toStartMin, 0, 1439),
        rrule: normalizeRrule(d.recurrence ?? d.rrule) ?? undefined,
      },
      ...(atOf(o.at) ? { at: atOf(o.at) } : {}),
    }
  }
  if (kind === 'relmove' && typeof o.query === 'string' && o.query.trim()) {
    // #335: a relative nudge — a valid direction is required, else drop.
    const rm = (o.relmove && typeof o.relmove === 'object' ? o.relmove : o) as Record<
      string,
      unknown
    >
    const dirs = ['earlier', 'later', 'next_day', 'next_free'] as const
    if (!dirs.includes(rm.direction as never)) return null
    return {
      kind,
      query: o.query,
      relmove: {
        direction: rm.direction as (typeof dirs)[number],
        amountMin: optInt(rm.amountMin, 5, 600),
      },
      ...(atOf(o.at) ? { at: atOf(o.at) } : {}),
    }
  }
  if (kind === 'batch') {
    // #75: one op over a selector — a valid op is required, else drop.
    const bt = (o.batch && typeof o.batch === 'object' ? o.batch : o) as Record<string, unknown>
    const tags = ['work', 'private', 'health', 'rest'] as const
    if (bt.op !== 'shift' && bt.op !== 'moveToDay' && bt.op !== 'setTag') return null
    return {
      kind,
      batch: {
        dayOffset: optInt(bt.dayOffset, 0, 13),
        afterMin: optInt(bt.afterMin, 0, 1439),
        beforeMin: optInt(bt.beforeMin, 1, 1440),
        tag: tags.includes(bt.tag as never) ? (bt.tag as (typeof tags)[number]) : undefined,
        titleQuery: typeof bt.titleQuery === 'string' ? bt.titleQuery : undefined,
        op: bt.op,
        deltaMin: optInt(bt.deltaMin, -720, 720),
        toDayOffset: optInt(bt.toDayOffset, 0, 13),
        toTag: tags.includes(bt.toTag as never) ? (bt.toTag as (typeof tags)[number]) : undefined,
        confirmCount: optInt(bt.confirmCount, 1, 500),
        confirmToken: typeof bt.confirmToken === 'string' ? bt.confirmToken : undefined,
      },
    }
  }
  if (kind === 'merge' && typeof o.query === 'string' && o.query.trim()) {
    // #74: join same-tag blocks — a loose model may nest the day or hang it top-level.
    const mg = (o.merge && typeof o.merge === 'object' ? o.merge : o) as Record<string, unknown>
    return {
      kind,
      query: o.query,
      merge: { dayOffset: optInt(mg.dayOffset, 0, 13) },
      ...(atOf(o.at) ? { at: atOf(o.at) } : {}),
    }
  }
  if (kind === 'clear') {
    return {
      kind,
      scope: CLEAR_SCOPES.includes(o.scope as never) ? (o.scope as ClearScope) : 'upcoming',
    }
  }
  if (kind === 'remember') {
    const pr = (o.pref && typeof o.pref === 'object' ? o.pref : {}) as Record<string, unknown>
    const match = typeof pr.match === 'string' ? pr.match.trim() : ''
    const value = typeof pr.value === 'string' ? pr.value.trim() : ''
    if (!match || !value) return null
    return {
      kind,
      pref: {
        kind: PREF_KINDS.includes(pr.kind as PrefKind) ? (pr.kind as PrefKind) : 'fact',
        match,
        value,
        stated:
          typeof pr.stated === 'string' && pr.stated.trim()
            ? pr.stated.trim()
            : `${match} ${value}`,
      },
    }
  }
  if (kind === 'chat') return { kind, reply: typeof o.reply === 'string' ? o.reply : undefined }
  if (kind === 'insights') return { kind } // read-only; carries no fields
  if (kind === 'list') {
    /* read-only (#333). A weak model may nest the args or hang them at top
       level, and name the day or the offset — parseListDay takes either. */
    const l = (o.list && typeof o.list === 'object' ? o.list : o) as Record<string, unknown>
    const tag = (['work', 'private', 'health', 'rest'] as const).includes(l.tag as never)
      ? (l.tag as Tag)
      : undefined
    return { kind, list: { day: parseListDay(l.day), ...(tag ? { tag } : {}) } }
  }
  return null
}
