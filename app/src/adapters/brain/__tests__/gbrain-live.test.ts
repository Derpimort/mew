/* Live integration — requires a running `gbrain serve --http` and is
   env-gated so CI never depends on it:
   MEW_BRAIN_LIVE=1 MEW_BRAIN_TOKEN=gbrain_… npx vitest run gbrain-live */

import { describe, expect, it } from 'vitest'
import { createGbrainHttp } from '../gbrainHttp'
import { blockEventPage, prefPage } from '../senses'
import { META_SLUG } from '../records'
import type { Block } from '../../../domain/types'

const LIVE = process.env.MEW_BRAIN_LIVE === '1'

describe.skipIf(!LIVE)('gbrain serve, live round-trip', () => {
  const port = createGbrainHttp({
    url: () => process.env.MEW_BRAIN_URL ?? 'http://localhost:3131',
    token: () => process.env.MEW_BRAIN_TOKEN ?? '',
    enabled: () => true,
  })

  const block: Block = {
    id: 'live1',
    title: 'Interview — Mira',
    tag: 'work',
    dayKey: '2026-06-12',
    startMin: 13 * 60,
    endMin: 14 * 60,
    protected: true,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
  }

  it('health, completion ingest, pref ingest, recall', async () => {
    expect(await port.health()).toBe(true)
    await port.ingest(blockEventPage(block, 'completed', '2026-06-12', 14 * 60))
    await port.ingest(
      prefPage({
        kind: 'time-default',
        match: 'gym',
        value: 'starts 07:00',
        stated: 'gym is always 7am',
      })
    )
    /* keyless brains have no semantic leg — keyword recall is the floor
       this proof pins down (semantic rides the same path once the brain
       has an embedding key) */
    const lines = await port.recall('gym 7am', { limit: 5 })
    console.log('recall lines:', lines)
    expect(lines, 'recall must answer, not degrade (#249)').not.toBeNull()
    expect(lines!.some((l) => l.includes('pref/'))).toBe(true)

    const prefs = await port.listPrefs()
    console.log('prefs:', prefs)
    expect(
      prefs.some(
        (p) => p.kind === 'time-default' && p.match === 'gym' && p.value === 'starts 07:00'
      )
    ).toBe(true)
  }, 30_000)

  /* task 108 (4548): MEW reads a rule's page before it writes it, so a page
     already there is not sent twice. That rests on this answer: the pinned
     gbrain answers a page it does not hold with page_not_found, which the
     port reads as no page. The port gives null for that answer alone: any
     other answer gives a page or throws */
  it('a page the brain does not hold reads as no page, from its own answer', async () => {
    const missing = `pref/time-default-never-told-${Date.now().toString(36)}`
    await expect(port.getPage(missing)).resolves.toBeNull()
    /* this file's brain is fresh: MEW never moved into it */
    await expect(port.getPage(META_SLUG)).resolves.toBeNull()
  }, 30_000)
})
