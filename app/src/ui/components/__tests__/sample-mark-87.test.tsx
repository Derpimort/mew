/* Task 87 (the owner's decision): the sample week is marked wherever it
   shows. A line MEW said about it, a sample block's card, and the Settings
   cards that read its history while it is here each carry the mark, and none
   of them calls the sample's history the owner's. The owner's own lines,
   blocks and cards show no mark. Headless, as the sources, block-card and
   console suites render. Neutral fixtures. */

import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LogLine } from '../SessionLog'
import { BlockCard } from '../BlockCard'
import { NoticedCard } from '../NoticedCard'
import { MemoryConsole } from '../MemoryConsole'
import { MEMORY_CONSOLE_TITLE, type MemoryConsoleData } from '../../../domain/console'
import { INSIGHTS_CARD_TITLE, type InsightsCardData } from '../../../domain/insights'
import type { Block, ChatMessage } from '../../../domain/types'

const MARK = 'class="sample-mark"'
const TS = new Date(2026, 5, 10, 9, 40).getTime()
const noop = () => {}

const line = (over: Partial<ChatMessage>): ChatMessage => ({
  id: 'm1',
  role: 'mew',
  body: 'Mornings hold best for deep work.',
  ts: TS,
  ...over,
})

const block = (over: Partial<Block>): Block => ({
  id: 'b1',
  title: 'Planning review',
  tag: 'work',
  dayKey: '2026-06-10',
  startMin: 10 * 60,
  endMin: 11 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})

const CARD: InsightsCardData = {
  title: INSIGHTS_CARD_TITLE,
  rows: [{ label: 'best hours', value: 'mornings hold — 8/10 finished there', claim: 'bestBand' }],
}

const CONSOLE: MemoryConsoleData = {
  title: MEMORY_CONSOLE_TITLE,
  taskRules: [],
  rhythm: [
    { label: 'your best hours', value: 'mornings hold — 8/10 finished there', claim: 'bestBand' },
  ],
  standingRules: [],
  pending: [
    {
      match: 'planning review',
      offer: 'block planning review as 45 min of work in the afternoon?',
      support: 4,
      rule: { match: 'planning review', durationMin: 45, tag: 'work', window: 'afternoon' },
    },
  ],
  dismissed: [],
  empty: false,
}
const consoleHtml = (sample?: boolean) =>
  renderToStaticMarkup(
    <MemoryConsole
      data={CONSOLE}
      sample={sample}
      onConfirm={noop}
      onForget={noop}
      onReEnable={noop}
      onSavePref={noop}
      onForgetPref={noop}
    />
  )

describe('task 87: the sample is marked where it shows', () => {
  it('a line MEW said about the sample shows the mark; a line of the owner’s week does not', () => {
    expect(renderToStaticMarkup(<LogLine msg={line({ sample: true })} />)).toContain(MARK)
    expect(renderToStaticMarkup(<LogLine msg={line({})} />)).not.toContain(MARK)
  })

  it('a card MEW built about the sample shows the mark in its header', () => {
    const nudge = line({ role: 'nudge', nudgeType: 'morning-brief', sample: true })
    expect(renderToStaticMarkup(<LogLine msg={nudge} />)).toContain(MARK)
    expect(renderToStaticMarkup(<LogLine msg={{ ...nudge, sample: undefined }} />)).not.toContain(
      MARK
    )
  })

  it('a sample block’s card shows the mark; the owner’s block’s card does not', () => {
    const card = (b: Block) =>
      renderToStaticMarkup(<BlockCard block={b} isNow={false} onClose={noop} />)
    expect(card(block({ sample: true }))).toContain(MARK)
    expect(card(block({}))).not.toContain(MARK)
  })

  it('"what mew’s noticed" on the sample’s history is marked, and calls it the sample week’s', () => {
    const html = renderToStaticMarkup(<NoticedCard card={CARD} sample />)
    expect(html).toContain(MARK)
    expect(html).toMatch(/the sample week/i)
    expect(html, 'never the owner’s own history').not.toMatch(/your own history/i)

    const own = renderToStaticMarkup(<NoticedCard card={CARD} />)
    expect(own).not.toContain(MARK)
    expect(own).toMatch(/your own history/i)
  })

  it('the memory console on the sample’s history marks its rhythm and its offers, and names the sample week', () => {
    const html = consoleHtml(true)
    expect(html.split(MARK).length - 1, 'the rhythm and the offers').toBeGreaterThanOrEqual(2)
    expect(html).toMatch(/the sample week/i)
    expect(html, 'never what the owner finished').not.toMatch(/from what you finished/i)

    const own = consoleHtml()
    expect(own).not.toContain(MARK)
    expect(own).toMatch(/from what you finished in the last four weeks/i)
  })
})
