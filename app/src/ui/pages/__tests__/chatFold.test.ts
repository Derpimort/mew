/* VIEW 4: the folded chat's toggle counts MEW's turns since the chat was last
   open (before it ever was, since the owner's own last turn), so an offer
   never sits unseen behind it. */

import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../../../domain/types'
import { chatToggleLabel, latestTs, ownerLastSpoke, unseenMewTurns } from '../chatFold'

const msg = (role: ChatMessage['role'], ts: number): ChatMessage => ({
  id: `m${ts}`,
  role,
  body: role,
  ts,
})

const chat = [msg('mew', 1), msg('user', 2), msg('mew', 3), msg('tool', 4), msg('nudge', 5)]

describe('the folded chat', () => {
  it("counts MEW's replies and nudges after the owner's last turn, not tool receipts", () => {
    expect(ownerLastSpoke(chat)).toBe(2)
    expect(unseenMewTurns(chat, ownerLastSpoke(chat))).toBe(2)
    expect(unseenMewTurns([msg('mew', 1), msg('nudge', 2)], ownerLastSpoke([]))).toBe(2)
  })

  it('opening it sees everything so far; only later turns count', () => {
    const seen = latestTs(chat)
    expect(unseenMewTurns(chat, seen)).toBe(0)
    expect(unseenMewTurns([...chat, msg('nudge', 6)], seen)).toBe(1)
  })

  it('the toggle says the count in its name', () => {
    expect(chatToggleLabel(false, 0)).toEqual({ text: 'chat', label: 'chat' })
    expect(chatToggleLabel(false, 3)).toEqual({ text: 'chat · 3', label: 'chat, 3 new' })
    expect(chatToggleLabel(true, 3)).toEqual({ text: 'close chat', label: 'close chat' })
  })
})
