/* Markup pin for the memory console (#330). Headless (no jsdom), same pattern
   as noticedCard.test.tsx: renderToStaticMarkup and assert the contract — the
   heading, one data-claim per row (the traceability pin in the DOM), the
   presenter values verbatim, the edit/forget/re-enable affordances, and the
   kind empty state. Voice is pinned positive. The skin is fed a hand-built
   MemoryConsoleData so this test never depends on the presenter's math. */

import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryConsole } from '../MemoryConsole'
import { KEPT_FOR_MS, keptRules, recordsView } from '../memoryRecords'
import { MEMORY_CONSOLE_TITLE, type MemoryConsoleData } from '../../../domain/console'
import type { MemoryEvent, PrefPayload } from '../../../domain/types'

const noop = () => {}

const DATA: MemoryConsoleData = {
  title: MEMORY_CONSOLE_TITLE,
  taskRules: [
    {
      match: 'the deck',
      title: 'The deck',
      label: '90 min of deep work, mornings',
      support: 5,
      claim: 'learned from 5 times you did it',
      rule: { match: 'the deck', durationMin: 90, tag: 'work', window: 'morning' },
    },
  ],
  rhythm: [
    { label: 'your best hours', value: 'mornings hold — 8/10 finished there', claim: 'bestBand' },
    {
      label: 'your kindest day',
      value: 'tuesdays run lightest — about 3h, room to breathe',
      claim: 'weekdayLoad',
    },
  ],
  standingRules: [
    {
      match: 'gym',
      value: 'starts 07:00',
      stated: 'gym at 7am',
      pref: { kind: 'time-default', match: 'gym', value: 'starts 07:00', stated: 'gym at 7am' },
    },
  ],
  pending: [
    {
      match: 'standup',
      offer: 'block standup as 15 min of work in the morning?',
      support: 4,
      rule: { match: 'standup', durationMin: 15, tag: 'work', window: 'morning' },
    },
  ],
  dismissed: ['email'],
  empty: false,
}

describe('MemoryConsole — populated (#330)', () => {
  const html = renderToStaticMarkup(
    <MemoryConsole
      data={DATA}
      onConfirm={noop}
      onForget={noop}
      onReEnable={noop}
      onSavePref={noop}
      onForgetPref={noop}
    />
  )

  it('renders the heading and one data-claim per row (the traceability pin)', () => {
    expect(html).toMatch(/what i.{0,6}ve picked up about you/)
    for (const c of ['support', 'bestBand', 'weekdayLoad', 'stated', 'declined'])
      expect(html).toContain(`data-claim="${c}"`)
    // task(1) + rhythm(2) + standing(1) + pending(1) + dismissed(1) = 6 traceable rows
    expect(html.match(/data-claim=/g)).toHaveLength(6)
  })

  it('renders the presenter values verbatim — the console is a skin, not an author', () => {
    expect(html).toContain('90 min of deep work, mornings')
    expect(html).toContain('learned from 5 times you did it')
    expect(html).toContain('8/10 finished there')
    expect(html).toContain('tuesdays run lightest')
    expect(html).toContain('gym')
  })

  it('offers edit, forget, and re-enable affordances', () => {
    expect(html).toContain('>edit<')
    expect(html).toContain('>forget<')
    expect(html).toContain('>yes, always<') // confirm a pending offer
    expect(html).toContain('>let me learn it<') // re-enable a dismissed pattern
  })

  it('voice pin: no {missed, failed, behind, overdue} in the rendered console', () => {
    expect(html).not.toMatch(/missed|failed|behind|overdue/i)
  })
})

describe('MemoryConsole — empty (#330)', () => {
  const html = renderToStaticMarkup(
    <MemoryConsole
      data={{
        title: MEMORY_CONSOLE_TITLE,
        taskRules: [],
        rhythm: [],
        standingRules: [],
        pending: [],
        dismissed: [],
        empty: true,
      }}
      onConfirm={noop}
      onForget={noop}
      onReEnable={noop}
      onSavePref={noop}
      onForgetPref={noop}
    />
  )

  it('keeps the heading and shows the kind empty state, with zero claims', () => {
    expect(html).toMatch(/what i.{0,6}ve picked up about you/)
    expect(html).toContain('still getting to know you')
    expect(html).not.toContain('data-claim')
  })
})

describe('MemoryConsole — where memory is kept (MEMORY S6)', () => {
  const render = (records?: Parameters<typeof MemoryConsole>[0]['records']) =>
    renderToStaticMarkup(
      <MemoryConsole
        data={DATA}
        records={records}
        onConfirm={noop}
        onForget={noop}
        onReEnable={noop}
        onSavePref={noop}
        onForgetPref={noop}
      />
    )
  const on = (brainOn: boolean, status: Parameters<typeof recordsView>[2]) => ({
    ...recordsView(true, brainOn, status),
    onToggle: noop,
  })

  it('shows each state in positive words, with one switch', () => {
    expect(recordsView(false, true, null)).toMatchObject({ phase: 'off', chip: null })
    expect(recordsView(true, true, null)).toMatchObject({
      phase: 'starting',
      chip: { label: 'starting' },
    })
    expect(recordsView(true, true, { waiting: 3, phase: 'moving' })).toMatchObject({
      phase: 'starting',
    })
    expect(recordsView(true, true, { waiting: 0, phase: 'kept' })).toMatchObject({
      phase: 'kept',
      copy: 'Kept in your brain. Every change is saved here first and reaches it as soon as it answers.',
      chip: { label: 'kept in your brain', tone: 'teal' },
    })
    expect(recordsView(true, true, { waiting: 2, phase: 'kept' })).toMatchObject({
      phase: 'waiting',
      copy: 'Saved here, 2 changes waiting for your brain.',
      chip: { label: '2 waiting' },
    })
    /* a stopped brain: everything is still saved here */
    expect(recordsView(true, false, { waiting: 1, phase: 'kept' })).toMatchObject({
      phase: 'waiting',
      copy: 'Saved here, 1 change waiting for your brain.',
    })
    /* nothing waits: no count, and no chip */
    expect(recordsView(true, false, { waiting: 0, phase: 'kept' })).toEqual({
      on: true,
      phase: 'waiting',
      copy: 'Saved here. Your brain picks it up as soon as it answers.',
      chip: null,
    })
    expect(recordsView(true, true, { waiting: 0, phase: 'read-only' })).toMatchObject({
      phase: 'read-only',
    })
    for (const v of [
      recordsView(false, true, null),
      recordsView(true, true, null),
      recordsView(true, false, null),
      recordsView(true, false, { waiting: 0, phase: 'kept' }),
      recordsView(true, true, { waiting: 0, phase: 'read-only' }),
    ])
      expect(v.copy).not.toMatch(/\b(not|no|never|cannot|can't|won't|fail|lost|error)\b/i)
  })

  it('kept in your brain: a tinted chip, the switch on, and the card says the brain keeps it', () => {
    const html = render(on(true, { waiting: 0, phase: 'kept' }))
    expect(html).toContain('data-records="kept"')
    expect(html).toContain('Where memory is kept')
    expect(html).toContain('kept in your brain')
    expect(html).toContain('background:var(--teal-soft)')
    expect(html).toMatch(/role="switch" aria-checked="true"/)
    expect(html).toContain('Your brain keeps it, and every change is saved here first.')
    expect(html).not.toContain('Nothing is sent anywhere')
  })

  it('off: the switch is off and the card says it stays on this device', () => {
    const html = render({ ...recordsView(false, true, null), onToggle: noop })
    expect(html).toContain('data-records="off"')
    expect(html).toMatch(/role="switch" aria-checked="false"/)
    expect(html).toContain('It stays on this device.')
  })

  it('with no brain to keep it in, there is no switch', () => {
    const html = render(undefined)
    expect(html).not.toContain('data-records')
    expect(html).toContain('It stays on this device.')
  })
})

describe('MemoryConsole — rules let go, kept for 30 days (MEMORY S6)', () => {
  const DAY = 86_400_000
  const NOW = Date.UTC(2026, 11, 29, 12)
  const rule = (match: string, value: string): PrefPayload => ({
    kind: 'time-default',
    match,
    value,
    stated: `${match} ${value}`,
  })
  const SWIM = rule('swim', 'starts 06:00')
  const GYM = rule('gym', 'starts 07:00')
  const PIANO = rule('piano', 'starts 18:00')
  const READING = rule('reading', 'starts 21:00')
  const row = (id: string, ago: number, kind: MemoryEvent['kind'], more: Partial<MemoryEvent>) =>
    ({ id, ts: NOW - ago, kind, dayKey: '2026-12-01', ...more }) as MemoryEvent
  const pref = (id: string, ago: number, p: PrefPayload) => row(id, ago, 'preference', { pref: p })
  /* what the ledger keeps when a delete in the brain lets a rule go */
  const kept = [
    { at: NOW - 3 * DAY, rows: [pref('swim', 40 * DAY, SWIM)] },
    /* let go over 30 days ago */
    { at: NOW - KEPT_FOR_MS - 1, rows: [pref('gym', 40 * DAY, GYM)] },
    /* told again since: live */
    { at: NOW - 5 * DAY, rows: [pref('piano', 10 * DAY, PIANO)] },
    /* the rule as it last stood */
    {
      at: NOW - 2 * 3_600_000,
      rows: [
        pref('reading', 9 * DAY, { ...READING, value: 'starts 20:00' }),
        pref('reading-2', 8 * DAY, READING),
      ],
    },
    /* a learned rule: its rows left memory with the delete */
    {
      at: NOW - DAY,
      rows: [
        row('deep', 20 * DAY, 'learned_rule', { rule: { match: 'deep work', durationMin: 90 } }),
      ],
    },
  ]
  const memory = [
    pref('swim', 40 * DAY, SWIM),
    row('swim-go', 3 * DAY, 'forgotten_pref', { pref: { ...SWIM, value: '', stated: '' } }),
    pref('piano-2', 2 * DAY, { ...PIANO, value: 'starts 19:00' }),
    row('reading-go', 2 * 3_600_000, 'forgotten_pref', { pref: { ...READING, value: '' } }),
    row('deep-go', DAY, 'dismissed_rule', { rule: { match: 'deep work' } }),
  ]

  it('offers back each rule a delete in the brain let go in the last 30 days, as it last stood, newest first', () => {
    const views = keptRules(kept, memory, NOW)
    expect(views.map((k) => [k.match, k.value, k.when])).toEqual([
      ['reading', 'starts 21:00', 'let go today'],
      ['deep work', '90 min', 'let go 1 day ago'],
      ['swim', 'starts 06:00', 'let go 3 days ago'],
    ])
    expect(views[0].pref).toEqual(READING)
    expect(views[1].rule).toEqual({ match: 'deep work', durationMin: 90 })
    /* confirmed again: live, so no longer offered */
    const again = [
      ...memory,
      row('deep-2', 0, 'learned_rule', { rule: { match: 'deep work', durationMin: 90 } }),
    ]
    expect(keptRules(kept, again, NOW).map((k) => k.match)).toEqual(['reading', 'swim'])
  })

  it('shows them as tinted rounded rows with one tap to bring each back, also before anything else is learned', () => {
    const html = renderToStaticMarkup(
      <MemoryConsole
        data={{ ...DATA, empty: true }}
        kept={keptRules(kept, memory, NOW)}
        onBringBack={noop}
        onConfirm={noop}
        onForget={noop}
        onReEnable={noop}
        onSavePref={noop}
        onForgetPref={noop}
      />
    )
    expect(html).toContain('let go, kept for 30 days')
    expect(html.match(/data-claim="kept"/g)).toHaveLength(3)
    expect(html).toContain('starts 06:00 · let go 3 days ago')
    expect(html).toContain('90 min · let go 1 day ago')
    expect(html.match(/bring it back/g)).toHaveLength(3)
    expect(html).toContain('background:var(--ice-soft)')
    expect(html).toContain('border-radius:10px')
    const section = html.slice(html.indexOf('let go, kept for 30 days'))
    expect(section).not.toMatch(/border(-top|-bottom)?:/)
    expect(section).not.toContain('set-row')
    expect(section.replace(/<[^>]+>/g, ' ')).not.toMatch(
      /\b(not|no|never|cannot|can't|won't|fail|lost|error|deleted)\b/i
    )
  })

  it('with nothing let go, the section is not drawn', () => {
    const html = renderToStaticMarkup(
      <MemoryConsole
        data={DATA}
        kept={[]}
        onConfirm={noop}
        onForget={noop}
        onReEnable={noop}
        onSavePref={noop}
        onForgetPref={noop}
      />
    )
    expect(html).not.toContain('kept for 30 days')
  })
})
