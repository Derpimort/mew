/* Task 77 over PERF 16: "bring it back" on the restore offer, in a tab whose
   seat moved while the restore ran. The restore answers 'not-here' (another
   tab writes now, and the restore's own line says so): the answer holds no
   backup, says no "waits for its way back" card, and writes no setting, as
   the store's own answer did before the answers moved to their chunk. A fake
   door stands in for the store; the backup is held, so no file is read. */

import { describe, expect, it, vi } from 'vitest'

vi.mock('../../adapters/desktop', () => ({
  backupPath: (file = 'mew-backup.json') => `Documents/MEW/${file}`,
  hasBackup: async () => true,
  keepBackup: async () => null,
  readBackup: async () => null,
}))

import { answerOffer, type OfferDoor } from '../backupCare'
import type { ImportOutcome } from '../store'

function door(outcome: ImportOutcome) {
  const calls: string[] = []
  let held: string | null = '{"a backup":true}'
  const d: OfferDoor = {
    latest: 'mew-backup.json',
    offered: () => undefined,
    held: () => held,
    hold: (json) => {
      held = json
      calls.push(`hold ${json === null ? 'none' : 'the backup'}`)
    },
    save: async (patch) => calls.push(`save ${JSON.stringify(patch)}`),
    queueBackup: () => calls.push('queueBackup'),
    say: (body) => calls.push(`say ${body}`),
    offer: (body) => calls.push(`offer ${body}`),
    restore: async () => {
      calls.push('restore')
      return outcome
    },
    settleKeep: async () => 'kept',
    waits: (o) => calls.push(`waits ${o}`),
  }
  return { d, calls, held: () => held }
}

describe('task 77: the restore offer’s answer in a tab that no longer writes', () => {
  it("'not-here': nothing held, no card, no setting; the restore's own line is the one said", async () => {
    const { d, calls, held } = door('not-here')
    await answerOffer('accept', d)
    expect(calls).toEqual(['restore'])
    /* the backup the offer read stays as the offer left it (the writer's to answer) */
    expect(held()).toBe('{"a backup":true}')
  })

  it('a restore that waits for its way back still holds the backup and says why (G1, as it was)', async () => {
    const { d, calls } = door('needs-reload')
    await answerOffer('accept', d)
    expect(calls).toEqual(['restore', 'hold the backup', 'waits needs-reload'])
  })
})
