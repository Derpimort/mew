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
})

describe('task 94 B2: help offers things that work keyless', () => {
  it.each(['help', 'what can you do?'])('"%s" is the help reply', (text) => {
    expect(read(text)).toMatchObject({ kind: 'chat', help: true })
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

describe('task 94: the day-one WORKS list stays out of capture', () => {
  it.each([
    'plan my day',
    'plan tomorrow',
    'plan my day: paperwork 1h, fitness 40 min',
    'plan my week',
    "what's on today?",
    "what's left today?",
    'what do I have tomorrow?',
    'show me my week',
    'done with paperwork',
    'finished fitness',
    'undo',
    'undo that',
    'put it back',
    'move paperwork to tomorrow',
    'move fitness to 7pm',
    'move it to friday',
    'push fitness back an hour',
    'move paperwork later',
    'cancel fitness',
    'delete paperwork',
    'make paperwork 30 minutes',
    'make it longer',
    'rename paperwork to taxes',
    'schedule team sync tomorrow at 10',
    'block 2 hours for deep work tomorrow morning',
    'remember that I like to work out in the morning',
  ])('"%s" keeps its working route', (text) => {
    expect(read(text).kind).not.toBe('capture')
  })
})
