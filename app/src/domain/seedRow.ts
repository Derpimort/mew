/** DS-1: the demo week's history carries this mark in its ids. The demo is
    nobody's history: no brain page carries one of its rows (memorySync's
    rowsFor), and a device that joins a brain already holding MEW memory lets
    them go first (state/brainOutbox's joining step). Blocks and chat are the
    owner's to keep or change. */
export const SEED_ROW = 'seed-'

export const isSeedRow = (event: { id: string }) => event.id.startsWith(SEED_ROW)

/** Task 185: a row no brain page carries: the demo's (DS-1, above) or the
    sample history an earlier MEW's seed wrote (`sample`, domain/sampleHistory).
    The demo is let go at a join and at the horizon; the sample stays on this
    device, in every backup, until the owner sends it too. */
export const onNoPage = (event: { id: string; sample?: true }) =>
  isSeedRow(event) || event.sample === true
