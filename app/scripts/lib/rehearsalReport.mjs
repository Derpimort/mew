/* The rehearsal's report (scripts/rehearse-brain-move.mjs): what may be in
   it, and how it reads on the console.

   A MEW backup is private and this repo is public, so the report holds
   counts, kinds, dates and verdicts only. That is enforced here, not hoped
   for: every key and every string value must be a word from this closed
   vocabulary, a dayKey (2026-12-29) or an ISO week (2026-w53). A report with
   anything else is withheld whole, and the run fails. The engine
   (src/state/__tests__/brain-rehearsal-live.test.ts) writes only these
   words; a word it adds without adding it here withholds its report, which
   is the safe way to be wrong. */

/** what a memory row or a brain page can be */
export const KINDS = [
  'completed',
  'rolled',
  'drift',
  'interruption',
  'nudge_outcome',
  'nudge_mute',
  'rest_kept',
  'rest_skipped',
  'preference',
  'learned_rule',
  'dismissed_rule',
  'forgotten_pref',
  'weekly_summary',
]

export const CHECKS = [
  'local-copy-kept',
  'brain-pages-match',
  'second-launch-quiet',
  'switch-off-and-on',
  'restore-merges',
  'move-receipts',
]

export const RECEIPTS = [
  'moved-in',
  'sample-kept',
  'taken-from-brain',
  'page-left-as-is',
  'read-only',
  'restored',
  'nudge',
  'other',
]

/** where a run stopped: the engine's phases, and the script's own steps */
export const PHASES = [
  'load',
  'move',
  'second-launch',
  'switch',
  'restore',
  'report',
  'start-brain',
  'engine',
]

/** every key the report uses */
const FIELDS = [
  /* the report */
  'rehearsal',
  'verdict',
  'ranOn',
  'stoppedAt',
  'fault',
  'backup',
  'backupKinds',
  'load',
  'move',
  'checks',
  'failed',
  'readOnly',
  'cleanup',
  'withheld',
  /* a check */
  'check',
  'name',
  'counts',
  'byKind',
  'days',
  'weeks',
  'receipts',
  /* the backup */
  'rows',
  'rowsWithOrigin',
  'blocks',
  'captures',
  'chat',
  'chatDigests',
  /* rows before and after */
  'rowsAfter',
  'before',
  'after',
  'missing',
  'changed',
  'added',
  'stamped',
  'stampDevices',
  'sampleMarked',
  'daysDiffering',
  'otherTablesChanged',
  /* the move */
  'settled',
  'calls',
  'writes',
  'pagesWritten',
  'pagesRead',
  'pagesRestored',
  'narrativeWrites',
  'safetyCopies',
  'safetyCopyFirst',
  'otherAddressesRefused',
  'reads',
  'waiting',
  /* the brain */
  'pages',
  'meta',
  'unread',
  'deleted',
  'rules',
  'rulesMissing',
  'rulesDoubled',
  'rulesDiffer',
  'rulesExtra',
  'periods',
  'periodsDiffering',
  'periodsExtra',
  'weeksTotalsDiffer',
  'narrativePages',
  'digestsLocal',
  'digestsBrain',
  'onDevice',
  'local',
  'brain',
  'differ',
  'extra',
  'doubled',
  'totalsDiffer',
  /* a week's totals */
  'completed',
  'rolled',
  'deepMin',
  'restKept',
  'restSkipped',
  'drifts',
  /* the switch */
  'switchedOff',
  'localRowsKept',
  'localRowsChanged',
  'pagesDeletedInBrain',
  'pagesChangedWhileOff',
  'recordWritesWhileOff',
  'narrativeWritesWhileOff',
  'settledOnAgain',
  'writesOnAgain',
  'pagesChangedOnAgain',
  'waitingOnAgain',
  /* the restore */
  'lostSinceMove',
  'addedSinceMove',
  'backupRowsMissing',
  'backupRowsChanged',
  'sameContentTwiceBefore',
  'sameContentTwiceAfter',
  'pagesBefore',
  'pagesAfter',
  'brainMeta',
  'brainUnread',
  'brainPagesDeleted',
  'brainRulesDoubled',
  'brainRulesMissing',
  'brainRulesDiffer',
  'brainRulesExtra',
  'brainPeriodsDiffering',
  'brainPeriodsExtra',
  'brainWeeksTotalsDiffer',
  /* read-only and cleanup */
  'backupUnchanged',
  'brainRemoved',
  'profileRemoved',
]

const WORDS = new Set([
  ...KINDS,
  ...CHECKS,
  ...RECEIPTS,
  ...PHASES,
  ...FIELDS,
  'PASS',
  'FAIL',
  'lose-one-record',
  'lose-one-page',
])
const DAY = /^\d{4}-\d{2}-\d{2}$/
const WEEK = /^\d{4}-w\d{2}$/

/** a word the report may hold */
export function allowed(text) {
  return WORDS.has(text) || DAY.test(text) || WEEK.test(text)
}

/** The report as it may be shown, or null when anything in it is not a
    count, a kind, a date or a verdict (or it is nested past what the engine
    writes). */
export function vetReport(report) {
  const ok = (v, depth) => {
    if (depth > 5) return false
    if (v === null || typeof v === 'boolean') return true
    if (typeof v === 'number') return Number.isFinite(v)
    if (typeof v === 'string') return allowed(v)
    if (Array.isArray(v)) return v.every((x) => ok(x, depth + 1))
    if (typeof v === 'object')
      return Object.entries(v).every(([k, x]) => allowed(k) && ok(x, depth + 1))
    return false
  }
  return report && typeof report === 'object' && ok(report, 0) ? report : null
}

/** The report for a run whose engine report was withheld or never came. */
export function failedReport(fields) {
  return { rehearsal: 1, verdict: 'FAIL', checks: [], failed: [], ...fields }
}

const pairs = (counts = {}) =>
  Object.entries(counts)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ')

/** The console lines for a vetted report: the same words, laid out. */
export function renderReport(report) {
  const lines = [
    `MEW rehearsal of the move: ${report.verdict}${report.ranOn ? ` (${report.ranOn})` : ''}`,
  ]
  if (report.withheld)
    lines.push('report withheld: it held something besides counts, kinds, dates and verdicts')
  if (report.stoppedAt) lines.push(`stopped at: ${report.stoppedAt}`)
  if (report.fault) lines.push(`stand-in fault: ${report.fault}`)
  if (report.backup) lines.push(`backup: ${pairs(report.backup)}`)
  if (report.backupKinds && Object.keys(report.backupKinds).length)
    lines.push(`backup rows by kind: ${pairs(report.backupKinds)}`)
  if (report.load) lines.push(`load ${report.load.verdict}: ${pairs(report.load.counts)}`)
  if (report.move && Object.keys(report.move).length) lines.push(`move: ${pairs(report.move)}`)
  for (const c of report.checks ?? []) {
    lines.push(`check ${c.check} ${c.name} ${c.verdict}: ${pairs(c.counts)}`)
    if (c.receipts && Object.keys(c.receipts).length) lines.push(`  receipts: ${pairs(c.receipts)}`)
    if (c.verdict !== 'FAIL') continue
    for (const [kind, counts] of Object.entries(c.byKind ?? {}))
      if (counts.missing || counts.changed || counts.added || counts.doubled || counts.differ)
        lines.push(`  ${kind}: ${pairs(counts)}`)
    for (const [day, counts] of Object.entries(c.days ?? {}))
      lines.push(`  ${day}: ${pairs(counts)}`)
    for (const [week, counts] of Object.entries(c.weeks ?? {}))
      lines.push(`  ${week}: ${pairs(counts)}`)
  }
  if (report.failed?.length) lines.push(`failed: ${report.failed.join(', ')}`)
  if (report.readOnly) lines.push(`read-only: ${pairs(report.readOnly)}`)
  if (report.cleanup) lines.push(`cleanup: ${pairs(report.cleanup)}`)
  return lines
}
