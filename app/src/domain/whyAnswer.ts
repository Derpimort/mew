/* Task 107: "why is X there?" read from what placed the block.
   RED stub: the rows name each answer. */

import type { Block, ChatChoice, ChatMessage, PrefPayload, WhyAsk } from './types'

/** The reason still explains where the block stands. */
export const whyHolds = (_b: Block): boolean => false

/** The standing rule for the block's place. */
export function placeRule(
  _b: Block,
  _prefs: readonly PrefPayload[]
): { rule: PrefPayload; holds: boolean } | null {
  return null
}

/** The block a "why" asks about. */
export function whyTarget(
  _blocks: readonly Block[],
  _ask: WhyAsk,
  _todayKey: string,
  _nowMin: number,
  _referentId: string | null | undefined,
  _prefs: readonly PrefPayload[]
): Block | null {
  return null
}

/** The line when no block answers to the name. */
export function whyMissing(_query: string): string {
  return ''
}

/** A move's way back, while that still applies. */
export function wayBackFor(
  _chat: readonly ChatMessage[],
  _blocks: Block[],
  _b: Block,
  _todayKey: string
): { msgId: string; choice: ChatChoice; live: boolean; with: string[] } | null {
  return null
}

/** What placed the block, in one line. */
export function whyLine(_inp: {
  b: Block
  prefs: readonly PrefPayload[]
  todayKey: string
  back?: { live: boolean; with: string[] } | null
}): string {
  return ''
}
