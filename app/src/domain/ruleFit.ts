/* Task 106 (PLANNER): a stub for the red rows; the change fills it in. */

import type { Block, ChatChoice, PrefPayload, PrefSpec } from './types'

type FitSpec = Extract<PrefSpec, { t: 'flex' } | { t: 'anchor' }>

export interface RuleMisfit {
  block: Block
  match: string
  spec: FitSpec
  to: { startMin: number; endMin: number } | null
}

export interface FitScope {
  todayKey: string
  nowMin: number
  dayKey?: string
  match?: string
}

export function ruleMisfits(_blocks: Block[], _prefs: PrefPayload[], _at: FitScope): RuleMisfit[] {
  return []
}

export function ruleFitOffer(
  _blocks: Block[],
  _prefs: PrefPayload[],
  _at: FitScope,
  _chipId: string
): { body: string; choices: ChatChoice[] } | null {
  return null
}

export function ruleFitMove(
  _blocks: Block[],
  _prefs: PrefPayload[],
  _at: FitScope
): { name: string; blocks: Block[] | null; line: string } {
  return { name: '', blocks: null, line: '' }
}
