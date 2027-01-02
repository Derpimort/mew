import { describe, expect, it } from 'vitest'
import { carryYesterday } from '../dayProposal'
import type { Block, PrefPayload } from '../types'

const YESTERDAY = '2026-06-10'
const TODAY = '2026-06-11'
const PAPERWORK_AT: PrefPayload = {
  kind: 'time-default',
  match: 'paperwork',
  value: 'starts 20:30',
  stated: 'paperwork is always at 20:30',
  spec: { t: 'anchor', atMin: 20 * 60 + 30, toleranceMin: 0 },
}

const openYesterday = (over: Partial<Block> & Pick<Block, 'id' | 'title'>): Block => ({
  tag: 'work',
  dayKey: YESTERDAY,
  startMin: 20 * 60,
  endMin: 21 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})

describe('the morning carry-over', () => {
  it('moves the existing blocks into slots the rules rank, in one preview', () => {
    const blocks = [
      openYesterday({ id: 'personal', title: 'Personal time', tag: 'private' }),
      openYesterday({ id: 'paperwork', title: 'Paperwork' }),
      openYesterday({ id: 'partner', title: 'Partner time', tag: 'private' }),
    ]
    const offer = carryYesterday(blocks, TODAY, [PAPERWORK_AT], {
      nowMin: 8 * 60 + 30,
      hours: { startMin: 5 * 60 + 30, endMin: 22 * 60 },
    })
    expect(offer?.ghosts).toHaveLength(3)
    expect(offer?.ghosts.every((g) => g.kind === 'move' && g.dayKey === TODAY)).toBe(true)
    expect(offer?.ghosts.find((g) => g.blockId === 'paperwork')).toMatchObject({
      startMin: 20 * 60 + 30,
      endMin: 21 * 60 + 30,
    })
  })
})
