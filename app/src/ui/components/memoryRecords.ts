/* MEMORY S6: where memory is kept, as the memory console shows it. Pure,
   so the console's markup test and Settings read the same words. */

import type { BrainRecordsStatus } from '../../state/brainSync'

/** MEMORY S6: where memory is kept, as the console shows it. */
export interface RecordsView {
  on: boolean
  /** off: kept on this device; starting: moving into the brain; kept: the
      brain keeps it; waiting: saved here, changes on their way; read-only: a
      newer MEW moved the brain on */
  phase: 'off' | 'starting' | 'kept' | 'waiting' | 'read-only'
  copy: string
  chip: { label: string; tone: 'teal' | 'ice' | 'gold' } | null
}

/** Where memory is kept: the switch, whether a brain answers, and what the
    outbox last reported (null before it has). Positive words throughout. */
export function recordsView(
  on: boolean,
  brainOn: boolean,
  status: BrainRecordsStatus | null
): RecordsView {
  if (!on)
    return {
      on,
      phase: 'off',
      copy: 'Kept on this device. Switch on and your brain keeps it, with every change saved here first.',
      chip: null,
    }
  if (status?.phase === 'read-only')
    return {
      on,
      phase: 'read-only',
      copy: 'Your brain holds memory from a newer MEW, so I keep it here until this app updates.',
      chip: { label: 'kept here', tone: 'gold' },
    }
  const waiting = status?.waiting ?? 0
  if (!brainOn || (status?.phase === 'kept' && waiting > 0))
    return {
      on,
      phase: 'waiting',
      copy: `Saved here, ${waiting} change${waiting === 1 ? '' : 's'} waiting for your brain.`,
      chip: { label: `${waiting} waiting`, tone: 'gold' },
    }
  if (status?.phase !== 'kept')
    return {
      on,
      phase: 'starting',
      copy: 'Moving into your brain. Everything stays here meanwhile, and the move picks up where it left off.',
      chip: { label: 'starting', tone: 'ice' },
    }
  return {
    on,
    phase: 'kept',
    copy: 'Kept in your brain. Every change is saved here first and reaches it as soon as it answers.',
    chip: { label: 'kept in your brain', tone: 'teal' },
  }
}
