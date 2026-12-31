/* Markup pin for the memory console (#330). Headless (no jsdom), same pattern
   as noticedCard.test.tsx: renderToStaticMarkup and assert the contract — the
   heading, one data-claim per row (the traceability pin in the DOM), the
   presenter values verbatim, the edit/forget/re-enable affordances, and the
   kind empty state. Voice is pinned positive. The skin is fed a hand-built
   MemoryConsoleData so this test never depends on the presenter's math. */

import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryConsole } from '../MemoryConsole'
import {
  KEPT_FOR_MS,
  focusAfterBringBack,
  keptRules,
  ownDismissals,
  recordsView,
} from '../memoryRecords'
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

describe('MemoryConsole — PLANNER 8 round 3: a heading true for every rule, read at 4.5:1', () => {
  const observed: PrefPayload = {
    kind: 'priority',
    match: 'work',
    value: 'priority 1',
    stated: '16h of the 22h you finished these four weeks went to work, on 8 days',
    spec: { t: 'priority', rank: 1, tag: 'work' },
    source: 'observed',
  }
  const html = renderToStaticMarkup(
    <MemoryConsole
      data={{
        ...DATA,
        standingRules: [
          { match: 'work', value: 'priority 1', stated: observed.stated, pref: observed },
          ...DATA.standingRules,
        ],
      }}
      onConfirm={noop}
      onForget={noop}
      onReEnable={noop}
      onSavePref={noop}
      onForgetPref={noop}
    />
  )

  it('the standing rules sit under a heading true for what you told and what you do', () => {
    expect(html).toContain('>your standing rules</div>')
    expect(html).not.toContain('told me</div>')
    expect(html).toContain('from what you do: &quot;16h of the 22h')
    expect(html).toContain('you told me: &quot;gym at 7am&quot;')
  })

  it('the source lines and the row buttons use --muted (4.5:1 in carbon and white), never --faint', () => {
    expect(html).toContain(
      '<div style="font-size:10.5px;color:var(--muted);margin-top:2px">from what you do:'
    )
    expect(html).toContain('style="font-size:10.5px;color:var(--muted)">let me learn it</button>')
    expect(html).not.toContain('var(--faint)')
  })
})

describe('MemoryConsole — a planner rule whose words give no spec', () => {
  it('keeps the words as a note and says so in the row’s one live region', () => {
    const pref: PrefPayload = {
      kind: 'budget',
      match: 'fitness',
      value: 'about three sessions a week',
      stated: 'fitness about three sessions a week',
    }
    const html = renderToStaticMarkup(
      <MemoryConsole
        data={{
          ...DATA,
          standingRules: [{ match: pref.match, value: pref.value, stated: pref.stated, pref }],
        }}
        onConfirm={noop}
        onForget={noop}
        onReEnable={noop}
        onSavePref={noop}
        onForgetPref={noop}
      />
    )
    expect(html).toContain('I read no weekly budget in these words, so I keep them as a note.')
    expect(html.match(/role="status"/g)).toHaveLength(1)
  })

  it.each([
    { kind: 'ordering', match: 'paperwork', value: 'after partner time' },
    { kind: 'ordering', match: 'admin', value: 'batch my admin' },
    { kind: 'ordering', match: 'paperwork', value: 'before partner time' },
    { kind: 'priority', match: 'work', value: 'priority 1' },
  ] as const)('the planner reads $kind by its words, so no note shows: $value', (pref) => {
    const html = renderToStaticMarkup(
      <MemoryConsole
        data={{
          ...DATA,
          standingRules: [
            {
              match: pref.match,
              value: pref.value,
              stated: `${pref.match} ${pref.value}`,
              pref: { ...pref, stated: `${pref.match} ${pref.value}` },
            },
          ],
        }}
        onConfirm={noop}
        onForget={noop}
        onReEnable={noop}
        onSavePref={noop}
        onForgetPref={noop}
      />
    )
    if (pref.value === 'after partner time') console.log(html)
    expect(html).not.toContain('so I keep them as a note.')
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

  it('off with a brain connected: kept on this device, and the brain still gets its readable copy', () => {
    const html = render({ ...recordsView(false, true, null), onToggle: noop })
    expect(html).toContain('data-records="off"')
    expect(html).toMatch(/role="switch" aria-checked="false"/)
    expect(html).toContain('Kept on this device.')
    expect(html).toContain('Your brain still receives a readable copy of your rules and week.')
    expect(html).not.toContain('It stays on this device.')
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

  it('a rule a delete in the brain let go is listed once: under "let go", never as the owner\'s call', () => {
    const ledger = [{ ...kept[4], ref: 'learned_rule:deep work' }]
    /* the brain's dismissal is dated when it let the rule go */
    expect(ownDismissals(['deep work'], ledger, memory)).toEqual([])
    /* the owner's own "not a rule", before or after, is theirs */
    const own = [
      ...memory,
      row('deep-no', 3 * DAY, 'dismissed_rule', { rule: { match: 'deep work' } }),
    ]
    expect(ownDismissals(['deep work'], ledger, own)).toEqual(['deep work'])
    /* with no ledger entry (a dismissal from another device) it is the owner's */
    expect(ownDismissals(['deep work'], [], memory)).toEqual(['deep work'])
    expect(ownDismissals(['deep work'], [kept[0]], memory)).toEqual(['deep work'])
  })

  it("a dismissal the brain's delete made stays the brain's with no ledger behind it (a restore onto another machine)", () => {
    const letGo = row('deep-let-go', 2 * DAY, 'dismissed_rule', {
      rule: { match: 'deep work' },
      letGo: true,
    })
    expect(ownDismissals(['deep work'], [], [letGo])).toEqual([])
    /* the owner's own "not a rule" beside it is still theirs */
    const own = row('deep-no', 3 * DAY, 'dismissed_rule', { rule: { match: 'deep work' } })
    expect(ownDismissals(['deep work'], [], [letGo, own])).toEqual(['deep work'])
  })

  it('each rule row and the heading can take focus, so a bring-back never drops it on the page', () => {
    const html = renderToStaticMarkup(
      <MemoryConsole
        data={DATA}
        kept={keptRules(kept, memory, NOW)}
        onBringBack={noop}
        onConfirm={noop}
        onForget={noop}
        onReEnable={noop}
        onSavePref={noop}
        onForgetPref={noop}
      />
    )
    expect(html).toContain('<h2 tabindex="-1">')
    expect(html).toMatch(/data-match="the deck" tabindex="-1"/)
    for (const r of DATA.standingRules)
      expect(html).toContain(`data-match="${r.match}" tabindex="-1"`)
  })

  it('after a bring-back, focus goes to the next "bring it back", or after the last to the rule itself', () => {
    const el = (match?: string) => ({
      dataset: { match },
      focus: vi.fn(),
      scrollIntoView: vi.fn(),
    })
    const card = (buttons: ReturnType<typeof el>[], rows: ReturnType<typeof el>[]) => {
      const heading = el()
      return {
        heading,
        querySelectorAll: (q: string) => (q.includes('kept') ? buttons : rows),
        querySelector: () => heading,
      } as unknown as Parameters<typeof focusAfterBringBack>[0] & { heading: ReturnType<typeof el> }
    }
    /* two left after the middle one goes: the one now at its place */
    const next = [el(), el()]
    focusAfterBringBack(card(next, []), 'swim', 1)
    expect(next[1].focus).toHaveBeenCalledOnce()
    expect(next[1].focus).toHaveBeenCalledWith()
    /* the last one went past the end: the one before */
    const one = [el()]
    focusAfterBringBack(card(one, []), 'swim', 3)
    expect(one[0].focus).toHaveBeenCalledOnce()
    /* none left: the rule's own row, back in its list */
    const rows = [el('gym'), el('swim')]
    focusAfterBringBack(card([], rows), 'swim', 0)
    expect(rows[1].focus).toHaveBeenCalledOnce()
    expect(rows[0].focus).not.toHaveBeenCalled()
    /* the section above it went: it comes to the middle of the view, so its
       list's label and its whole focus ring show */
    expect(rows[1].focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(rows[1].scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    /* and when it is not drawn, the card heading */
    const bare = card([], [el('gym')])
    focusAfterBringBack(bare, 'swim', 0)
    expect(bare.heading.focus).toHaveBeenCalledOnce()
    expect(bare.heading.scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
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

describe('MemoryConsole — task 86 (round 2): a note kept in your words says them once', () => {
  const NOTE = 'I always review the week on friday afternoons'
  const note: PrefPayload = { kind: 'fact', match: NOTE, value: NOTE, stated: NOTE }
  const html = renderToStaticMarkup(
    <MemoryConsole
      data={{
        ...DATA,
        standingRules: [{ match: NOTE, value: NOTE, stated: NOTE, pref: note }],
      }}
      onConfirm={noop}
      onForget={noop}
      onReEnable={noop}
      onSavePref={noop}
      onForgetPref={noop}
    />
  )

  it('its row shows the words once, and where they came from', () => {
    expect(html.split(`>${NOTE}<`).length - 1, 'the words, shown once').toBe(1)
    expect(html).not.toContain(`&quot;${NOTE}&quot;`)
    expect(html).toContain('margin-top:2px">you told me</div>')
  })

  it('a rule whose name and value differ keeps both, and the words it came from', () => {
    const gym = renderToStaticMarkup(
      <MemoryConsole
        data={DATA}
        onConfirm={noop}
        onForget={noop}
        onReEnable={noop}
        onSavePref={noop}
        onForgetPref={noop}
      />
    )
    expect(gym).toContain('>gym<')
    expect(gym).toContain('>starts 07:00<')
    expect(gym).toContain('you told me: &quot;gym at 7am&quot;')
  })
})
