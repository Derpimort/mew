/* The folded chat (VIEW 4, under 860 px; task 294: in the Week, under
   1236 px): the toggle that opens it says how many turns MEW has posted
   since the owner last had it open, so a morning brief or an offer never sits
   unseen behind it (offer-then-confirm needs the offer seen). Before the chat
   is first opened, "since" is the owner's own last turn. Tool receipts ride
   their turn and are not counted on their own. */

import type { ChatMessage } from '../../domain/types'

/** When the owner last spoke: the newest of their own turns, or 0. */
export function ownerLastSpoke(chat: readonly ChatMessage[]): number {
  for (let i = chat.length - 1; i >= 0; i--) if (chat[i].role === 'user') return chat[i].ts
  return 0
}

/** MEW's turns (replies and nudges) posted after `since`. */
export function unseenMewTurns(chat: readonly ChatMessage[], since: number): number {
  let count = 0
  for (let i = chat.length - 1; i >= 0 && chat[i].ts > since; i--)
    if (chat[i].role === 'mew' || chat[i].role === 'nudge') count++
  return count
}

/** The newest message's time: what the owner has seen once the chat was open. */
export const latestTs = (chat: readonly ChatMessage[]): number => chat.at(-1)?.ts ?? 0

/** The toggle's words: what it shows, and its accessible name. */
export function chatToggleLabel(open: boolean, unseen: number): { text: string; label: string } {
  if (open) return { text: 'close chat', label: 'close chat' }
  if (!unseen) return { text: 'chat', label: 'chat' }
  return { text: `chat · ${unseen}`, label: `chat, ${unseen} new` }
}
