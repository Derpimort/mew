/* Markup pin for the block-card remove affordance (#334). Headless (no jsdom),
   same pattern as noticedCard.test.tsx: renderToStaticMarkup + assert the
   contract. The store is mocked to no-op actions so the card renders without
   IndexedDB. The interactive confirm (click → "Remove?" → delete) is the store's
   removeBlock path (covered in the store tests) and the browser shoot; here we
   pin that the affordance is PRESENT where it must be — including on a done
   block (the cage lifts) — and absent where it must not (calendar events). */

import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Block } from '../../../domain/types'

vi.mock('../../../state/store', () => ({
  useMew: (sel: (s: Record<string, () => void>) => unknown) =>
    sel({
      toggleComplete: () => {},
      reopenBlock: () => {},
      startNow: () => {},
      interruptBlock: () => {},
      moveToNextFree: () => {},
      toggleProtected: () => {},
      removeBlock: () => {},
      makeOwnCopy: () => {},
      splitInTwo: () => {},
      /* the calendars a shared meeting names (#80) */
      settings: {
        calendars: [
          { id: 'work@acme', name: 'Google · Work (primary)' },
          { id: 'family@home', name: 'Google · Family' },
        ],
      } as unknown as () => void,
    }),
}))

const { BlockCard } = await import('../BlockCard')

function mk(over: Partial<Block>): Block {
  return {
    id: 'b1',
    title: 'Prod release',
    tag: 'work',
    dayKey: '2026-06-09',
    startMin: 19 * 60 + 45,
    endMin: 20 * 60 + 45,
    protected: true,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}

const render = (block: Block) =>
  renderToStaticMarkup(<BlockCard block={block} isNow={false} onClose={() => {}} />)

describe('BlockCard — remove affordance (#334)', () => {
  it('a done block is no longer walled off: its card offers Remove', () => {
    const html = render(mk({ status: 'done' }))
    expect(html).toContain('Remove')
    expect(html).toContain('· done') // the ✓/done marker still shows — it stays a mew until deleted
  })

  it('an open block gains Remove alongside its Move/Hold actions', () => {
    const html = render(mk({ status: 'open' }))
    expect(html).toContain('Remove')
    expect(html).toContain('Move')
  })

  it('a calendar (external) block is never offered Remove — not ours to delete', () => {
    const html = render(mk({ status: 'open', external: { calId: 'g', eventId: 'e' } }))
    expect(html).not.toContain('Remove')
  })

  it('the initial control is the affordance, not the confirm (confirm is one tap in)', () => {
    const html = render(mk({ status: 'done' }))
    expect(html).toContain('>Remove<')
    expect(html).not.toContain('Remove the mew?')
  })
})

/* task 88: a done block opens again from its card, the dock's included (the
   dock renders this same card for the selected block); the tap is the store's
   reopenBlock, pinned in done-reversible-88.test.ts */
describe('BlockCard — a done block opens again (task 88)', () => {
  it('a done block\'s card offers "Open again" beside Remove', () => {
    const html = render(mk({ status: 'done' }))
    expect(html).toMatch(/<button[^>]*>Open again<\/button>/)
    expect(html).toContain('Remove')
  })

  it('a done calendar block offers "Open again" too: the mew is the owner\'s', () => {
    const html = render(mk({ status: 'done', external: { calId: 'g', eventId: 'e' } }))
    expect(html).toContain('Open again')
  })

  it('an open block\'s card keeps its own actions, and "Open again" is for done blocks', () => {
    expect(render(mk({}))).not.toContain('Open again')
  })
})

describe('BlockCard — one meeting on two calendars (#80)', () => {
  it('names both calendars on the card', () => {
    const html = render(
      mk({
        external: {
          calId: 'work@acme',
          eventId: 'a1',
          alsoOn: [{ calId: 'family@home', eventId: 'b1' }],
        },
        calendarRefs: ['work@acme', 'family@home'],
      })
    )
    expect(html).toContain('on Work and Family')
  })

  it("the calendars' full names are the line's title, for a line the card cuts short", () => {
    const html = render(
      mk({
        external: {
          calId: 'work@acme',
          eventId: 'a1',
          alsoOn: [{ calId: 'family@home', eventId: 'b1' }],
        },
        calendarRefs: ['work@acme', 'family@home'],
      })
    )
    expect(html).toMatch(/class="cm" title="on Work and Family"/)
  })

  it('a meeting on one calendar names none', () => {
    const html = render(mk({ external: { calId: 'work@acme', eventId: 'a1' } }))
    expect(html).not.toContain(' on Work')
    expect(html).not.toMatch(/class="cm" title=/)
  })
})

/* task 89: on a laptop Week an hour is about 23 px tall, so the dock's card is
   the pointer's other way to resize. Only the view that passes onStep (the
   Week dock) shows the two buttons; the rule they follow is weekKeys'
   dockStep, and the browser case (e2e/week-hour.spec.ts) taps them. */
describe("BlockCard — the Week dock's 'longer' and 'shorter' (task 89)", () => {
  const dock = (block: Block) =>
    renderToStaticMarkup(
      <BlockCard
        block={block}
        isNow={false}
        variant="dock"
        onStep={() => null}
        onClose={() => {}}
      />
    )

  it('a timed block of its own shows both, as chips of the step kind', () => {
    const html = dock(mk({ status: 'open' }))
    expect(html).toContain('class="ca step"')
    expect(html).toContain('>longer<')
    expect(html).toContain('>shorter<')
  })

  it('a card without onStep (the dial, the Focus view) has neither', () => {
    const html = render(mk({ status: 'open' }))
    expect(html).not.toContain('>longer<')
    expect(html).not.toContain('>shorter<')
  })

  it('a done block, a calendar event and an all-day label have neither, as none has a resize grip', () => {
    for (const block of [
      mk({ status: 'done' }),
      mk({ status: 'open', external: { calId: 'g', eventId: 'e' } }),
      mk({ status: 'open', allDay: true, startMin: 0, endMin: 24 * 60 }),
    ])
      expect(dock(block)).not.toContain('>longer<')
  })
})

describe('BlockCard — the Week dock takes a calendar copy and splits a block', () => {
  const dock = (block: Block) =>
    renderToStaticMarkup(
      <BlockCard block={block} isNow={false} variant="dock" onClose={() => {}} />
    )

  it("an imported calendar block offers to become the owner's own copy", () => {
    const html = dock(mk({ external: { calId: 'g', eventId: 'e' } }))
    expect(html).toContain('>make it my own copy<')
    expect(html).toContain('>split in two<')
  })

  it('an open timed block offers split in two on the Week dock alone', () => {
    expect(dock(mk({}))).toContain('>split in two<')
    expect(render(mk({}))).not.toContain('>split in two<')
  })

  it('an all-day calendar entry does not offer the timed take-over control', () => {
    const html = dock(
      mk({ allDay: true, startMin: 0, endMin: 24 * 60, external: { calId: 'g', eventId: 'e' } })
    )
    expect(html).not.toContain('>make it my own copy<')
  })

  it('a done block and an all-day label do not offer a timed split', () => {
    expect(dock(mk({ status: 'done' }))).not.toContain('>split in two<')
    expect(dock(mk({ allDay: true, startMin: 0, endMin: 24 * 60 }))).not.toContain('>split in two<')
  })
})
