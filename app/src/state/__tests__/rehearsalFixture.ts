/* A synthetic MEW backup for the rehearsal's own tests
   (scripts/__tests__/rehearse-brain-move*.test.ts). Neutral, made up, and
   shaped like what exportJson writes: blocks, captures, chat, memory, chat
   digests and settings.

   Every free-text field (a rule's match and words, a title, a chat line, a
   digest line) carries a marker, MARKER plus two digits. The privacy test
   runs the command on this file and looks for MARKER in everything the
   command shows and writes; rule slugs carry the match too, so a leaked
   slug is caught the same way.

   The profile is one a MEW from before the move left: no row carries an
   origin (`by`), two old weeks are already folded into summaries, a rule
   was let go after it was told, and the settings name an endpoint of the
   owner's own (example.test, which the rehearsal must never reach). */

import type { LearnedRule } from '../../domain/prefs'
import type {
  Block,
  Capture,
  ChatMessage,
  MemoryEvent,
  MemoryKind,
  PrefPayload,
  Settings,
} from '../../domain/types'

export const MARKER = 'zqmark'

export interface RehearsalBackup {
  blocks: Block[]
  captures: Capture[]
  chat: ChatMessage[]
  memory: MemoryEvent[]
  chatDigests: { dayKey: string; lines: string[]; ts: number }[]
  settings: Partial<Settings>
}

const pad = (n: number) => String(n).padStart(2, '0')
const at = (day: string, h = 9, m = 0) => new Date(`${day}T${pad(h)}:${pad(m)}:00`).getTime()
let n = 0
/** the next marker, as a word to put in front of a text */
const mark = (text: string) => `${MARKER}${pad(++n)} ${text}`

/** The backup, fresh each call (the markers restart at 01). `prefs` adds
    that many more told preferences (the listing of preference pages the
    brain gives back stops at 30; a profile past it is a case of its own),
    every fourth of them let go again. */
export function rehearsalBackup(opts: { prefs?: number } = {}): RehearsalBackup {
  n = 0
  const pref = (id: string, day: string, pref: PrefPayload): MemoryEvent => ({
    id,
    ts: at(day),
    kind: 'preference',
    dayKey: day,
    pref,
  })
  const rule = (id: string, kind: MemoryKind, day: string, rule: LearnedRule): MemoryEvent => ({
    id,
    ts: at(day),
    kind,
    dayKey: day,
    rule,
  })
  const memory: MemoryEvent[] = [
    pref('p-gym', '2026-10-05', {
      kind: 'time-default',
      match: mark('gym'),
      value: 'starts 07:00',
      stated: mark('gym at seven'),
    }),
    pref('p-review', '2026-10-06', {
      kind: 'duration-default',
      match: mark('review'),
      value: '45 min',
      stated: mark('reviews take 45 minutes'),
    }),
    pref('p-writing', '2026-10-07', {
      kind: 'priority',
      match: mark('writing'),
      value: 'priority 1',
      stated: mark('writing comes first'),
      spec: { t: 'priority', rank: 1 },
      source: 'stated',
    }),
    pref('p-reading', '2026-10-08', {
      kind: 'budget',
      match: mark('reading'),
      value: 'at least 3h a week',
      stated: mark('read three hours a week'),
      spec: { t: 'budget', unit: 'min', floor: 180 },
    }),
    rule('r-standup', 'learned_rule', '2026-10-09', {
      match: mark('standup'),
      durationMin: 15,
      tag: 'work',
    }),
    rule('r-walk', 'learned_rule', '2026-10-10', {
      match: mark('walk'),
      durationMin: 30,
      tag: 'health',
      stated: mark('walks are half an hour'),
    }),
    rule('r-lunch', 'dismissed_rule', '2026-10-11', { match: mark('lunch') }),
  ]
  for (let i = 0; i < (opts.prefs ?? 0); i++) {
    const day = `2026-09-${pad(1 + (i % 28))}`
    const match = mark(`errand ${i}`)
    memory.push(
      pref(`p-errand-${i}`, day, {
        kind: 'duration-default',
        match,
        value: `${15 + (i % 4) * 15} min`,
        stated: mark(`errand ${i} takes a while`),
      })
    )
    if (i % 4 === 3)
      memory.push({
        id: `p-errand-${i}-let-go`,
        ts: at(day, 20),
        kind: 'forgotten_pref',
        dayKey: day,
        pref: { kind: 'duration-default', match, value: '', stated: '' },
      })
  }
  /* the ordering an offer kept (PLANNER 8's shape), then a rule let go */
  const email = mark('email')
  const standupAgain = mark('standup notes')
  memory.push(
    pref('p-email', '2026-10-12', {
      kind: 'ordering',
      match: email,
      value: `after ${standupAgain}`,
      stated: mark('on 3 days you did email right after standup notes'),
      spec: { t: 'if-then', when: `${standupAgain} is done`, then: email },
      source: 'observed',
    }),
    {
      id: 'p-review-let-go',
      ts: at('2026-11-20', 18),
      kind: 'forgotten_pref',
      dayKey: '2026-11-20',
      pref: { kind: 'duration-default', match: memory[1].pref!.match, value: '', stated: '' },
    }
  )

  /* two old weeks, folded the way an older MEW folded them */
  const summary = (week: string, day: string, s: MemoryEvent['summary']): MemoryEvent => ({
    id: `ws:${week}:local`,
    ts: at(day),
    kind: 'weekly_summary',
    dayKey: day,
    foldedAt: at('2026-11-02', 3),
    summary: s,
  })
  memory.push(
    summary('2026-w42', '2026-10-12', {
      completed: 6,
      rolled: 1,
      deepMin: 180,
      restKept: 2,
      restSkipped: 0,
      drifts: 1,
    }),
    summary('2026-w43', '2026-10-19', {
      completed: 4,
      rolled: 2,
      deepMin: 90,
      restKept: 1,
      restSkipped: 1,
      drifts: 0,
    })
  )

  /* raw history over five weeks */
  const days = [
    '2026-11-03',
    '2026-11-04',
    '2026-11-10',
    '2026-11-11',
    '2026-11-12',
    '2026-11-17',
    '2026-11-24',
    '2026-12-01',
  ]
  let e = 0
  const ev = (
    kind: MemoryKind,
    day: string,
    h: number,
    rest: Partial<MemoryEvent> = {}
  ): MemoryEvent => ({
    id: `e${pad(++e)}`,
    ts: at(day, h),
    kind,
    dayKey: day,
    ...rest,
  })
  for (const [i, day] of days.entries()) {
    memory.push(
      ev('completed', day, 10, {
        title: mark('deep work'),
        tag: 'work',
        plannedMin: 90,
        deep: true,
        startMin: 540,
        endMin: 630,
        attention: 'focus',
      }),
      ev('completed', day, 12, {
        title: mark('walk'),
        tag: 'health',
        plannedMin: 30,
        startMin: 720,
        endMin: 750,
        attention: 'background',
      })
    )
    if (i % 2 === 0) memory.push(ev('rolled', day, 17, { title: mark('paperwork'), tag: 'work' }))
    if (i % 3 === 0) memory.push(ev('drift', day, 15, { title: mark('inbox'), tag: 'work' }))
    if (i % 3 === 1) memory.push(ev('interruption', day, 14, { title: mark('call') }))
    if (i % 4 === 0) {
      memory.push(ev('nudge_outcome', day, 11, { nudgeType: 'drift', outcome: 'accepted' }))
      memory.push(ev('nudge_mute', day, 12, { nudgeType: 'morning-brief' }))
    }
    /* a rest verdict is written at the day's rollover, on the first tick of
       the next day (store.ts, tick); a rest row at 21:00 sharp on its own
       day is only ever 2026.9.0's sample history (task 185) */
    const verdict = ev(i % 3 === 2 ? 'rest_skipped' : 'rest_kept', day, 23)
    memory.push({ ...verdict, ts: at(day, 23, 59) + 67_000 })
  }

  const blocks = [
    ['b1', 'planning', 540, 600, 'work'],
    ['b2', 'run', 420, 465, 'health'],
    ['b3', 'dinner with friends', 1140, 1260, 'private'],
  ].map(([id, title, startMin, endMin, tag]): Block => ({
    id: id as string,
    title: mark(title as string),
    tag: tag as Block['tag'],
    dayKey: '2026-12-02',
    startMin: startMin as number,
    endMin: endMin as number,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
  }))
  const captures: Capture[] = [
    { id: 'c1', title: mark('buy stamps'), createdAt: at('2026-12-01', 8), status: 'open' },
    { id: 'c2', title: mark('book a haircut'), createdAt: at('2026-12-01', 9), status: 'open' },
  ]
  const chat: ChatMessage[] = [
    { id: 'm1', role: 'user', body: mark('plan my week'), ts: at('2026-12-01', 8, 1) },
    { id: 'm2', role: 'mew', body: mark('Your week is planned.'), ts: at('2026-12-01', 8, 2) },
  ]
  const chatDigests = [
    { dayKey: '2026-11-24', lines: [`you: ${mark('move the review')}`], ts: at('2026-11-25', 3) },
  ]
  const settings: Partial<Settings> = {
    brainEnabled: true,
    brainUrl: 'http://brain.example.test:3131',
    brainToken: '',
    overnightConsolidation: true,
  }
  return { blocks, captures, chat, memory, chatDigests, settings }
}
