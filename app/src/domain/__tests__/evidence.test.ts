/* PLANNER 4: the evidence table. Keyless answers come from it, every model's
   context carries its entry for a research question, and it holds only what
   the lane research supports, each finding with its strength in plain words. */

import { describe, expect, it } from 'vitest'
import { EVIDENCE, evidenceAnswer, evidenceFor, evidenceSource } from '../evidence'
import { createRulesAdapter } from '../../adapters/model/rules'
import type { ConverseChunk, ToolExecutor, WeekContext } from '../../adapters/model/types'

const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi

describe('the keyless answer to "is a 90-minute focus block better?"', () => {
  const ans = evidenceAnswer('is a 90-minute focus block better?')

  it('answers from the table with its strength and source', () => {
    expect(ans).not.toBeNull()
    expect(ans!.text).toContain('Keep focus in one unbroken stretch, sized to the work.')
    expect(ans!.text).toContain('How strong: two lab experiments agree (Leroy, 2009).')
    expect(ans!.sources).toEqual([
      {
        url: 'https://doi.org/10.1016/j.obhdp.2009.04.002',
        title: 'Leroy, 2009',
        preview:
          'Finishing a task before you switch keeps your full attention for the next one; switching mid-task leaves part of it behind.',
      },
    ])
  })

  it("every paper's finding fits the sources list's preview whole", () => {
    for (const e of EVIDENCE) expect(evidenceSource(e).preview).toBe(e.finding)
  })

  it('calls the set length a rule of thumb rather than a finding', () => {
    expect(ans!.text).toContain('rules of thumb')
  })

  it('the keyless floor speaks it, then pins the paper as the reply source', async () => {
    const floor = createRulesAdapter(() => new Date(2026, 5, 9, 10))
    const out: ConverseChunk[] = []
    for await (const c of floor.converse(
      [{ role: 'user', text: 'is a 90-minute focus block better?' }],
      {} as WeekContext,
      {} as ToolExecutor
    ))
      out.push(c)
    expect(out).toEqual([ans!.text, { sources: ans!.sources }])
  })
})

describe('which questions wake the table', () => {
  it.each([
    ['should I schedule my leisure or keep it loose?', 'leisure'],
    ['is it better to go to the gym at the same time every day?', 'flexible-goals'],
    ['does planning my day help when I get interrupted a lot?', 'interruptions'],
    ['is pomodoro actually proven?', 'focus-length'],
  ])('%s → %s', (q, id) => {
    expect(evidenceFor(q).map((e) => e.id)).toContain(id)
  })

  it.each([
    'block 90 minutes of deep work tomorrow',
    'do I have free time tomorrow?',
    'move the deck to friday',
    'what is on my day?',
  ])('a scheduling ask or plain question stays with the grammar: %s', (q) => {
    expect(evidenceFor(q)).toEqual([])
    expect(evidenceAnswer(q)).toBeNull()
  })
})

describe('the table holds only what the research supports', () => {
  it.each(EVIDENCE.map((e) => [e.id, e] as const))('%s: strength, citation, DOI', (_id, e) => {
    expect(e.strength.length).toBeGreaterThan(0)
    expect(e.cite).toMatch(/\b(19|20)\d\d$/)
    expect(e.url).toMatch(/^https:\/\/doi\.org\/10\./)
  })

  it.each(EVIDENCE.map((e) => [e.id, e] as const))(
    '%s says what to do (positive voice)',
    (_id, e) => {
      const words = [e.advice, e.finding, e.strength, e.caveat ?? ''].join(' ')
      expect(words.match(NEGATION)).toBeNull()
    }
  )

  it('claims none of the rules of thumb the research leaves out', () => {
    const claims = EVIDENCE.map((e) => `${e.advice} ${e.finding}`).join(' ')
    expect(claims).not.toMatch(
      /ultradian|90[\s-]min|52\s*\/\s*17|pomodoro|23 min|days? to (form|build)|ego depletion|chronotype|night owl|early bird/i
    )
  })

  it('cites exactly the four papers of the lane research', () => {
    expect(EVIDENCE.map((e) => e.cite).sort()).toEqual([
      'Beshears et al., 2021',
      'Leroy, 2009',
      'Parke et al., 2018',
      'Tonietto & Malkoc, 2016',
    ])
  })
})
