/* Task 94, slice B1-B3: the next free-time readout, executable help, and
   corrections that leave the inbox alone. The 26 WORKS lines from the day-one
   table stay out of capture. From NOW, Tuesday, June 9, 9:40. */

import { describe, expect, it } from 'vitest'
import { parseCommand } from '../parse'

const NOW = new Date(2026, 5, 9, 9, 40)
const read = (text: string) => parseCommand(text, NOW)

describe('task 94 B1: what is next and whether a time is free', () => {
  it.each<[string, object]>([
    ["what's next?", { kind: 'list', list: { day: 0, next: true } }],
    ['what now?', { kind: 'list', list: { day: 0, next: true } }],
    ['am I free at 3pm?', { kind: 'list', list: { day: 0, at: 15 * 60 } }],
  ])('"%s"', (text, want) => {
    expect(read(text)).toMatchObject(want)
  })

  it.each([
    ['am I free at 3pm tomorrow?', 1],
    ['am I free at 3pm on friday?', 3],
  ])('"%s" reads that day at 15:00', (text, day) => {
    expect(read(text)).toMatchObject({ kind: 'list', list: { day, at: 15 * 60 } })
  })

  it('"am I free at 3?" reads 15:00, as the floor reads a bare due hour', () => {
    expect(read('am I free at 3?')).toMatchObject({ kind: 'list', list: { day: 0, at: 15 * 60 } })
  })
})

describe('task 94 B2: help offers things that work keyless', () => {
  it.each(['help', 'what can you do?'])('"%s" is the help reply', (text) => {
    expect(read(text)).toMatchObject({ kind: 'chat', help: true })
  })
})

describe('task 94 B2: the keep-a-rule chip shows the form', () => {
  it('"show me how to keep a rule" is a reply, not a rule write', () => {
    expect(read('show me how to keep a rule')).toMatchObject({ kind: 'chat', helpRule: true })
  })
})

describe('task 94 B3: a correction captures nothing', () => {
  it.each(["that's wrong", 'not that one'])('"%s" offers undo first', (text) => {
    expect(read(text)).toMatchObject({ kind: 'chat', correction: 'wrong' })
  })

  it('"wrong day" also offers tomorrow and a day pick', () => {
    expect(read('wrong day')).toMatchObject({ kind: 'chat', correction: 'day' })
  })

  it('the day-pick chip asks for the day', () => {
    expect(read('pick a day')).toMatchObject({ kind: 'chat', pickDay: true })
  })
})

describe('task 94: every WORKS line keeps its exact route', () => {
  it.each<[string, object]>([
    ['plan my day', { kind: 'proposeDay', proposeDay: { dayOffset: 0, apply: true } }],
    ['plan tomorrow', { kind: 'proposeDay', proposeDay: { dayOffset: 1, apply: true } }],
    ['plan my day: paperwork 1h, fitness 40 min', { kind: 'proposeDay' }],
    ['plan my week', { kind: 'plan' }],
    ["what's on today?", { kind: 'list', list: { day: 0 } }],
    ["what's left today?", { kind: 'list', list: { day: 0 } }],
    ['what do I have tomorrow?', { kind: 'list', list: { day: 1 } }],
    ['show me my week', { kind: 'list', list: { day: 'week' } }],
    ['done with paperwork', { kind: 'complete', query: 'paperwork' }],
    ['finished fitness', { kind: 'complete', query: 'fitness' }],
    ['undo', { kind: 'undo' }],
    ['undo that', { kind: 'undo' }],
    ['put it back', { kind: 'undo' }],
    ['move paperwork to tomorrow', { kind: 'move', query: 'paperwork' }],
    ['move fitness to 7pm', { kind: 'move', query: 'fitness' }],
    ['move it to friday', { kind: 'move', query: '@referent' }],
    ['push fitness back an hour', { kind: 'move', query: 'fitness' }],
    ['move paperwork later', { kind: 'relmove', query: 'paperwork' }],
    ['cancel fitness', { kind: 'remove', query: 'fitness' }],
    ['delete paperwork', { kind: 'remove', query: 'paperwork' }],
    ['make paperwork 30 minutes', { kind: 'edit', query: 'paperwork' }],
    ['make it longer', { kind: 'edit', query: '@referent' }],
    ['rename paperwork to taxes', { kind: 'edit', query: 'paperwork' }],
    ['schedule team sync tomorrow at 10', { kind: 'plan' }],
    ['block 2 hours for deep work tomorrow morning', { kind: 'plan' }],
    ['remember that I like to work out in the morning', { kind: 'remember' }],
  ])('"%s"', (text, want) => {
    expect(read(text)).toMatchObject(want)
  })
})
