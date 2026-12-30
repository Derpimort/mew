/* DS-1: how an untouched seed is told (state/seedPrint.ts) */

import { describe, expect, it } from 'vitest'
import type { Block, Capture, ChatMessage } from '../../domain/types'
import { seed } from '../seed'
import { printWeek, untouchedSeed } from '../seedPrint'

const seeded = () => seed(new Date(2026, 5, 9, 9, 40))
const say = (role: ChatMessage['role'], body = 'hello'): ChatMessage => ({
  id: `m-${role}`,
  role,
  body,
  ts: 1,
})

describe('printWeek', () => {
  it('follows what each block says, not the order of its fields or of the list', () => {
    const { blocks } = seeded()
    const shuffled = [...blocks]
      .reverse()
      .map((b) => Object.fromEntries(Object.entries(b).reverse()) as unknown as Block)
    expect(printWeek(shuffled)).toBe(printWeek(blocks))
  })

  it('changes with any field of any block the owner holds', () => {
    const { blocks } = seeded()
    const print = printWeek(blocks)
    expect(
      printWeek(blocks.map((b, i) => (i === 3 ? { ...b, startMin: b.startMin + 15 } : b)))
    ).not.toBe(print)
    expect(
      printWeek(blocks.map((b, i) => (i === 0 ? { ...b, title: `${b.title}!` } : b)))
    ).not.toBe(print)
    expect(printWeek(blocks.slice(1))).not.toBe(print)
  })

  it('leaves out the meals and breathers MEW places itself', () => {
    const { blocks } = seeded()
    const meal: Block = { ...blocks[0], id: 'meal-1', title: 'Lunch', placedBy: 'sustenance' }
    expect(printWeek([...blocks, meal])).toBe(printWeek(blocks))
  })
})

describe('untouchedSeed', () => {
  const capture = { id: 'c1' } as unknown as Capture

  it('holds while the week prints as seeded and only MEW has spoken', () => {
    const s = seeded()
    const print = printWeek(s.blocks)
    const chat = [...s.chat, say('mew'), say('nudge'), say('tool')]
    expect(untouchedSeed(print, { blocks: s.blocks, captures: [], chat })).toBe(true)
  })

  it('ends with a changed week, a capture or a message from the owner', () => {
    const s = seeded()
    const print = printWeek(s.blocks)
    const base = { blocks: s.blocks, captures: [] as Capture[], chat: s.chat }
    expect(untouchedSeed(print, { ...base, blocks: s.blocks.slice(1) })).toBe(false)
    expect(untouchedSeed(print, { ...base, captures: [capture] })).toBe(false)
    expect(untouchedSeed(print, { ...base, chat: [...s.chat, say('user')] })).toBe(false)
  })

  it("is false for a profile with no print: not seeded here, or the owner's already", () => {
    const s = seeded()
    expect(untouchedSeed(undefined, { blocks: s.blocks, captures: [], chat: s.chat })).toBe(false)
  })
})
