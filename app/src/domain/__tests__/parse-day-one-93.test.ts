/* Task 93, groups 1-3 (the day-one sentences, the task's table 1/2): the
   keyless grammar reads what a new owner types first into kinds that exist.
   Group 3 (fitness, workout, exercise, partner and personal time are not
   work) is in the RC (parse.test.ts, ruling 3988's root tags). From NOW,
   Tuesday, June 9, 9:40: tomorrow is 1, friday 3. */

import { describe, expect, it } from 'vitest'
import { parseCommand } from '../parse'

const NOW = new Date(2026, 5, 9, 9, 40)
const read = (text: string) => parseCommand(text, NOW)

/* written first: lines these reads leave as they were */
describe('task 93 guards: what the day-one reads leave alone', () => {
  it.each([
    /* a to-do with its time, led by what to do: the inbox's */
    ['call the bank at 5 about the loan', 'capture'],
    ['call the bank at 5', 'capture'],
    /* a time stated as past: a completion, never a block */
    ['finished reading at 3', 'complete'],
  ] as const)('"%s" stays a %s', (text, kind) => {
    expect(read(text).kind).toBe(kind)
  })

  it.each([
    /* "done" inside a longer sentence names no block */
    ['I am done with this job and ready for a new one', 'complete'],
    /* a time in a rule's words, a question, a sentence: no block */
    ['lunch is at 12:30', 'plan'],
    ['what about lunch at 12:30', 'plan'],
    ['we meet at 3', 'plan'],
    ['is fitness at 6pm?', 'plan'],
    /* a standing rule's words are the rule readers' (#406's RULE_SHAPED) */
    ['paperwork every day at 9', 'plan'],
    ['fitness always at 7am', 'plan'],
  ] as const)('"%s" is no %s', (text, kind) => {
    expect(read(text).kind).not.toBe(kind)
  })
})

describe('task 93 group 1: a completion said plainly completes the block', () => {
  it.each<[string, object]>([
    ['done', { kind: 'complete', query: '@referent' }],
    ['I finished paperwork', { kind: 'complete', query: 'paperwork' }],
    ['paperwork is done', { kind: 'complete', query: 'paperwork' }],
    ['mark paperwork as done', { kind: 'complete', query: 'paperwork' }],
    ['paperwork done', { kind: 'complete', query: 'paperwork' }],
    ['mark it done', { kind: 'complete', query: '@referent' }],
    ['finished', { kind: 'complete', query: '@referent' }],
  ])('"%s"', (text, want) => {
    expect(read(text)).toMatchObject(want)
  })
})

describe('task 93 group 2: a stated time with no verb places the block', () => {
  it.each<[string, object]>([
    ['fitness at 6pm', { kind: 'plan', places: [{ title: 'fitness', startMin: 1080 }] }],
    ['meeting at 2pm', { kind: 'plan', places: [{ title: 'meeting', startMin: 840 }] }],
    ['lunch at 12:30', { kind: 'plan', places: [{ title: 'lunch', startMin: 750 }] }],
    [
      'I have a dentist appointment on friday at 10am',
      {
        kind: 'plan',
        places: [{ title: 'dentist appointment', tag: 'health', dayOffset: 3, startMin: 600 }],
      },
    ],
    [
      'team sync tomorrow at 10',
      { kind: 'plan', places: [{ title: 'team sync', dayOffset: 1, startMin: 600 }] },
    ],
    ['dinner at 7pm', { kind: 'plan', places: [{ title: 'dinner', startMin: 1140 }] }],
    [
      'personal time after dinner',
      {
        kind: 'plan',
        places: [{ title: 'personal time', window: 'evening', afterDinner: true }],
      },
    ],
  ])('"%s"', (text, want) => {
    expect(read(text)).toMatchObject(want)
  })

  /* ruling 3988 holds: a bare hour from 1 to 7 is the afternoon, a guess */
  it('"fitness at 6" is 18:00, marked as a guess', () => {
    expect(read('fitness at 6')).toMatchObject({
      kind: 'plan',
      places: [{ title: 'fitness', startMin: 1080, halfDay: true }],
    })
  })
})

/* review round 1 (m3): a contracted "is" is the "is" form */
describe('task 93 round 1: "paperwork\'s done" completes paperwork', () => {
  it.each<[string, string]>([
    ["paperwork's done", 'paperwork'],
    ["the report's done", 'report'],
    ["deck's finished", 'deck'],
  ])('"%s"', (text, query) => {
    expect(read(text)).toMatchObject({ kind: 'complete', query })
  })
  it.each(["it's not done", "that's not done"])('"%s" is no completion', (text) => {
    expect(read(text).kind).not.toBe('complete')
  })
})

/* review round 1 (M1, M2): a line that names no block reads as it does on
   the release branch: chat, a sentence, a status or a time a thing keeps */
describe('task 93 round 1: talk is no block', () => {
  it.each([
    /* chat: the line's lead, or the name's */
    ['thanks, see you at 5', 'chat'],
    ['ok, lunch at 12:30', 'chat'],
    ['cool, see you tonight', 'chat'],
    /* round 2: a chat word that is a whole word leads chat */
    ['good morning, gym at 6', 'chat'],
    ['hey, yoga at 7', 'chat'],
    ['cool yoga at 7', 'chat'],
    /* round 2, with the fix: a greeting said longer, then a pause */
    ['hiya, gym at 6', 'chat'],
    ['heyy, lunch at 12:30', 'chat'],
    /* round 2: the whole line's own check reads as before */
    ['goodnight', 'chat'],
    ['hiya', 'chat'],
    ['okk', 'chat'],
    ['see you at 5', 'capture'],
    ['talk to you tonight', 'capture'],
    ['catch you at 5', 'capture'],
    /* "I have" leads a block only with its article */
    ['I have to call mom at 5', 'capture'],
    ['I have nothing tonight', 'capture'],
    ['I have time at 3', 'capture'],
    /* a name with its own verb, or a contracted "is" */
    ['work starts at 9', 'capture'],
    ['my day starts at 8', 'capture'],
    ['school ends at 3', 'capture'],
    ['the gym opens at 6', 'capture'],
    ['flight lands at 9pm', 'capture'],
    ["dinner's at 7", 'capture'],
    /* a status */
    ['home at 6', 'capture'],
    ['busy tonight', 'capture'],
    ['out tonight', 'capture'],
    /* a to-do led by what to do, in #406's reader (M2) */
    ['meet sam at 3', 'capture'],
  ] as const)('"%s" stays a %s', (text, kind) => {
    expect(read(text).kind).toBe(kind)
  })
})

/* review round 1 (m1): names the verbless shape is for */
describe('task 93 round 1: a name that only looks like a to-do places its block', () => {
  it.each<[string, string, number]>([
    ['I have a call at 3', 'call', 900],
    ['follow-up at 2pm', 'follow-up', 840],
    ['check-in at 9', 'check-in', 540],
    ['drop-off at 8', 'drop-off', 480],
    ['job interview at 10am', 'job interview', 600],
    ['half marathon at 7am', 'half marathon', 420],
  ])('"%s"', (text, title, startMin) => {
    expect(read(text)).toMatchObject({ kind: 'plan', places: [{ title, startMin }] })
  })
})

/* review round 2 (M1-r2): a name whose first letters spell a chat word
   ("yo" in yoga, "hi" in hike) is a name: the chat check reads whole words */
describe("task 93 round 2: a name that starts with a chat word's letters places its block", () => {
  it.each<[string, RegExp, number]>([
    ['yoga at 7', /^yoga$/, 1140],
    ['HIIT at 6pm', /^hiit$/i, 1080],
    ['hike at 9', /^hike$/, 540],
    ['cooldown at 6', /^cooldown$/, 1080],
    ['OKR review at 3', /^okr review$/i, 900],
    ['thanksgiving dinner at 6', /^thanksgiving dinner$/, 1080],
  ])('"%s"', (text, title, startMin) => {
    expect(read(text)).toMatchObject({
      kind: 'plan',
      places: [{ title: expect.stringMatching(title), startMin }],
    })
  })
})

/* review round 1 (m2): a negated, partial or conditional "done" completes
   nothing */
describe('task 93 round 1: a "done" that is not yet done completes nothing', () => {
  it('"paperwork not done" stays a capture', () => {
    expect(read('paperwork not done').kind).toBe('capture')
  })
  it.each([
    'paperwork almost done',
    'paperwork still not finished',
    "I've finished for the day",
    'add gym once paperwork is done',
    "let me know when it's done",
    'call me if the deck is done',
  ])('"%s" is no completion', (text) => {
    expect(read(text).kind).not.toBe('complete')
  })
})

/* review round 1 (M2): the to-do reader is #406's, shared, so its plain
   ordering reads the words this task added too */
describe('task 93 round 1: the shared to-do reader in a plain ordering', () => {
  it('"paperwork after partner time" is still the ordering rule', () => {
    expect(read('paperwork after partner time')).toMatchObject({
      kind: 'remember',
      pref: { kind: 'ordering', match: 'paperwork' },
    })
  })
  it('"update the deck after standup", a to-do led by what to do, is no rule', () => {
    expect(read('update the deck after standup').kind).not.toBe('remember')
  })
  /* review round 2 (m1): a hyphenated lead is a name, so the ordering takes it */
  it('"check-in after standup" is the ordering rule', () => {
    expect(read('check-in after standup')).toMatchObject({
      kind: 'remember',
      pref: { kind: 'ordering', match: 'check-in' },
    })
  })
})
