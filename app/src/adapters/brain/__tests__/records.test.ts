/* Records (MEMORY S1): the v1 page format every later slice stands on. What
   these pin: every memory kind and every pref kind survives render → gbrain →
   parse exactly; an rc1 build still reads what this build writes and skips
   what it retires; the hash ignores whitespace; a broken page is named, never
   guessed at; lossy slugs never merge two rules; and the pages senses writes
   with the switch off stay byte-for-byte what rc1 wrote. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import type { MemoryEvent, MemoryKind, PrefKind, PrefPayload } from '../../../domain/types'
import {
  META_SLUG,
  MORE_FIELDS,
  RECORD_V,
  eventsOf,
  mergedEvents,
  parseRecord,
  prefFromBody,
  prefSlug,
  ruleSlug,
  type EventMark,
  type MemRecord,
  type RecordPage,
  type RecordWarning,
} from '../records'
import {
  canonicalJson,
  dayLogSlug,
  isoWeekKey,
  recordHash,
  recordMarkdown,
  recordOf,
  recordSlug,
  renderRecord,
  retiredRecord,
  stateRecord,
  weekLogSlug,
} from '../recordRender'
import { forgottenPrefPage, learnedRulePage, parsePrefBody, prefPage } from '../senses'
import { isDayEvent } from '../../../domain/memory'
import { localPrefState } from '../../../domain/prefMerge'

/* ── the kinds, read from types.ts so a new one fails here by name ── */

const TYPES = fileURLToPath(new URL('../../../domain/types.ts', import.meta.url))

/** The string members of a union alias in domain/types.ts. Read from the
    source, not from a list kept here, so a kind added there with no case
    here fails by name. */
function unionOf(name: string): string[] {
  const sf = ts.createSourceFile(TYPES, readFileSync(TYPES, 'utf8'), ts.ScriptTarget.Latest, true)
  const alias = sf.statements.find(
    (s): s is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(s) && s.name.text === name
  )
  if (!alias) throw new Error(`types.ts declares no type ${name}`)
  const out: string[] = []
  const walk = (t: ts.TypeNode): void => {
    if (ts.isUnionTypeNode(t)) t.types.forEach(walk)
    else if (ts.isParenthesizedTypeNode(t)) walk(t.type)
    else if (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal)) out.push(t.literal.text)
    else throw new Error(`${name} has a member that is not a string literal: ${t.getText(sf)}`)
  }
  walk(alias.type)
  return out
}

/* ── fixtures: neutral, fixed clock ─────────────────────────────── */

const BY = 'dev-a'
const DAY = '2026-12-29'
const TS = Date.UTC(2026, 11, 29, 7, 0)

/** PrefPayload with any JSON in `spec`: the codec carries it as-is, so the
    older kinds' cases try shapes PrefSpec does not name (a null, a nested
    object) through a cast. The planner's kinds below are typed. */
const pref = (p: Record<string, unknown>): PrefPayload => p as unknown as PrefPayload

/** One case per PrefKind, each with a spec. A Record, so a new PrefKind also
    fails `tsc -b` here by name. */
const PREF_CASES: Record<PrefKind, PrefPayload> = {
  'time-default': pref({
    kind: 'time-default',
    match: 'gym',
    value: '7:00',
    stated: 'gym is always 7:00',
    spec: { t: 'anchor', atMin: 420, durationMin: 60, toleranceMin: 15, weekendToleranceMin: 30 },
    source: 'stated',
  }),
  'duration-default': pref({
    kind: 'duration-default',
    match: 'standup',
    value: '15m',
    stated: 'standup takes 15 minutes',
    spec: {
      t: 'flex',
      minMin: 10,
      maxMin: 20,
      earliestStartMin: 540,
      latestStartMin: 600,
      skippable: true,
    },
    source: 'stated',
  }),
  flexibility: pref({
    kind: 'flexibility',
    match: 'deep work',
    value: 'stays where it is',
    stated: 'deep work stays put',
    spec: { t: 'priority', rank: 1, tag: 'work' },
    source: 'observed',
  }),
  ordering: pref({
    kind: 'ordering',
    match: 'order lunch',
    value: 'after standup',
    stated: 'lunch order goes after standup',
    spec: { t: 'if-then', when: 'standup ends', then: 'order lunch' },
  }),
  fact: pref({
    kind: 'fact',
    match: '2026-12-29',
    value: 'launch day',
    stated: 'the launch is on 2026-12-29',
    spec: {
      t: 'budget',
      unit: 'min',
      floor: 120,
      target: 240,
      cap: 300,
      days: ['mon', 'wed'],
      note: null,
      nested: { a: [1, 2.5, -3], b: '' },
    },
  }),
  /* the planner's kinds (PLANNER slice 2), typed: each spec in its own shape */
  priority: {
    kind: 'priority',
    match: 'paperwork',
    value: 'priority 2',
    stated: 'priorities: fitness, paperwork, work',
    spec: { t: 'priority', rank: 2 },
    source: 'stated',
  },
  budget: {
    kind: 'budget',
    match: 'personal time',
    value: 'at least 21h a week, aiming for 25h, at least 1h each weekday',
    stated: 'at least 21h of personal time a week',
    spec: { t: 'budget', unit: 'min', floor: 1260, target: 1500, dailyFloorMin: 60 },
    source: 'stated',
  },
  anchor: {
    kind: 'anchor',
    match: 'dinner',
    value: 'around 18:45',
    stated: 'dinner is at 18:45',
    spec: { t: 'anchor', atMin: 1125, durationMin: 45, toleranceMin: 15, weekendToleranceMin: 30 },
    source: 'stated',
  },
  flex: {
    kind: 'flex',
    match: 'lunch',
    value: '45–60 min, starting between 11:00 and 13:30',
    stated: 'lunch between 11:00 and 13:30 for 45-60 min',
    spec: { t: 'flex', minMin: 45, maxMin: 60, earliestStartMin: 660, latestStartMin: 810 },
    source: 'stated',
  },
  float: {
    kind: 'float',
    match: 'evening float',
    value: '20:30–21:15 for paperwork, gaming or partner time',
    stated: 'the evening float',
    spec: {
      t: 'float',
      startMin: 1230,
      endMin: 1275,
      uses: ['paperwork', 'gaming', 'partner time'],
      useByDay: { tue: 'paperwork', thu: 'paperwork' },
    },
    source: 'observed',
  },
  'if-then': {
    kind: 'if-then',
    match: 'open midday',
    value: 'when a full 12:00–13:30, lunch at 11:00',
    stated: 'a full midday means lunch at 11:00',
    spec: { t: 'if-then', when: 'a full 12:00–13:30', then: 'lunch at 11:00' },
    source: 'stated',
  },
}

const ev = (id: string, kind: MemoryKind, extra: Partial<MemoryEvent> = {}): MemoryEvent => ({
  id,
  ts: TS,
  kind,
  dayKey: DAY,
  ...extra,
})

/** One case per MemoryKind. A Record, so a new MemoryKind also fails `tsc -b`. */
const EVENT_CASES: Record<MemoryKind, MemoryEvent> = {
  completed: ev('e-completed', 'completed', {
    tag: 'work',
    plannedMin: 60,
    deep: true,
    title: 'Deep work — 7:00 start',
    startMin: 420,
    endMin: 480,
    attention: 'focus',
  }),
  rolled: ev('e-rolled', 'rolled', {
    tag: 'private',
    plannedMin: 30,
    title: 'Order lunch',
    startMin: 750,
    endMin: 780,
  }),
  drift: ev('e-drift', 'drift'),
  interruption: ev('e-interruption', 'interruption'),
  nudge_outcome: ev('e-nudge', 'nudge_outcome', { nudgeType: 'guard', outcome: 'declined' }),
  nudge_mute: ev('e-nudge-mute', 'nudge_mute', { nudgeType: 'morning-brief' }),
  rest_kept: ev('e-rest-kept', 'rest_kept'),
  rest_skipped: ev('e-rest-skipped', 'rest_skipped'),
  preference: ev('e-pref', 'preference', { pref: PREF_CASES['time-default'] }),
  learned_rule: ev('e-rule', 'learned_rule', {
    rule: {
      match: 'the deck',
      durationMin: 90,
      tag: 'work',
      window: 'morning',
      attention: 'focus',
      protected: true,
      rrule: { freq: 'WEEKLY', interval: 1, until: '2027-03-01', byday: ['MO', 'TH'] },
      stated: 'yes, 90m mornings',
    },
  }),
  dismissed_rule: ev('e-dismissed', 'dismissed_rule', { rule: { match: 'email' } }),
  forgotten_pref: ev('e-forgot', 'forgotten_pref', {
    pref: { kind: 'time-default', match: 'gym', value: '', stated: '' },
  }),
  weekly_summary: ev('e-week', 'weekly_summary', {
    dayKey: '2026-11-02',
    summary: { completed: 12, rolled: 3, deepMin: 240, restKept: 4, restSkipped: 1, drifts: 2 },
  }),
}

/* ── helpers ─────────────────────────────────────────────────────── */

/** What get_page hands back as compiled_truth for a put_page of `content`:
    the body after the frontmatter, trimmed (verified live on the pin). */
function throughGbrain(content: string): string {
  const m = content.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/)
  if (!m) throw new Error('no frontmatter')
  return m[1].trim()
}

function fenceOf(body: string): string {
  const lines = body.split('\n')
  const open = lines.findLastIndex((l) => l === '```json')
  const close = lines.findIndex((l, i) => i > open && l === '```')
  return lines.slice(open + 1, close).join('\n')
}

function roundTrip(rec: MemRecord): { page: RecordPage; back: MemRecord | null; warns: string[] } {
  const page = renderRecord(rec)
  const warns: string[] = []
  const back = parseRecord(throughGbrain(recordMarkdown(page)), (code) => warns.push(code))
  return { page, back, warns }
}

/** The rc1 reader, verbatim as v2026.12-rc1 shipped it (senses.ts
    parsePrefBody). Frozen here so this build's parsePrefBody can move on
    while the compatibility promise stays pinned to what is in the field. */
function rc1ParsePrefBody(body: string): PrefPayload | null {
  const m = body.match(/```json\s*\n([\s\S]*?)\n```/)
  if (!m) return null
  try {
    const p = JSON.parse(m[1]) as PrefPayload
    if (typeof p.match === 'string' && typeof p.value === 'string' && typeof p.kind === 'string')
      return p
    return null
  } catch {
    return null
  }
}

function warnsOf(body: string): { out: MemRecord | null; warns: [RecordWarning, string][] } {
  const warns: [RecordWarning, string][] = []
  const out = parseRecord(body, (code, detail) => warns.push([code, detail]))
  return { out, warns }
}

/* ── the acceptance tests ───────────────────────────────────────── */

describe('records: round trips', () => {
  it('every MemoryKind and PrefKind round-trips exactly, spec included', () => {
    const memoryKinds = unionOf('MemoryKind')
    const prefKinds = unionOf('PrefKind')
    expect(memoryKinds.length).toBeGreaterThan(10)
    expect(prefKinds.length).toBeGreaterThan(4)

    for (const kind of memoryKinds) {
      const row = (EVENT_CASES as Record<string, MemoryEvent | undefined>)[kind]
      expect(row, `no round-trip case for MemoryKind '${kind}'`).toBeDefined()
      const rec = recordOf(row!, BY)
      expect(rec, `MemoryKind '${kind}' has no record`).not.toBeNull()
      const { page, back, warns } = roundTrip(rec!)
      expect(warns, `MemoryKind '${kind}'`).toEqual([])
      expect(back, `MemoryKind '${kind}'`).toStrictEqual(rec)
      expect(eventsOf(back!), `MemoryKind '${kind}'`).toStrictEqual([row])
      /* parse → render gives back the same bytes */
      expect(renderRecord(back!).body, `MemoryKind '${kind}'`).toBe(page.body)
      expect(page.tags).toContain('mew-record')
    }

    for (const kind of prefKinds) {
      const p = (PREF_CASES as Record<string, PrefPayload | undefined>)[kind]
      expect(p, `no round-trip case for PrefKind '${kind}'`).toBeDefined()
      expect((p as { spec?: unknown }).spec, `PrefKind '${kind}' case has no spec`).toBeDefined()
      const row = ev(`e-${kind}`, 'preference', { pref: p })
      const { page, back, warns } = roundTrip(stateRecord(row, BY)!)
      expect(warns, `PrefKind '${kind}'`).toEqual([])
      expect(eventsOf(back!), `PrefKind '${kind}'`).toStrictEqual([row])
      expect(prefFromBody(page.body), `PrefKind '${kind}'`).toStrictEqual(p)
      expect(page.slug.startsWith(prefSlug(p!)), `PrefKind '${kind}'`).toBe(true)
      expect(page.tags).toEqual(['mew', 'mew-record', 'preference', kind])
    }
  })

  it('a day page holds many rows, one verbatim row per line, in a stable order', () => {
    const rows = [
      EVENT_CASES.rolled,
      { ...EVENT_CASES.completed, ts: TS - 60_000 },
      EVENT_CASES.drift,
      EVENT_CASES.nudge_outcome,
    ]
    const rec: MemRecord = { rec: 'events', period: DAY, by: BY, events: rows }
    const { page, back } = roundTrip(rec)
    expect(page.slug).toBe(`mew/log/${DAY}-dev-a`)
    expect(page.slug).toBe(dayLogSlug(DAY, BY))
    const want = [...rows].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id))
    expect(eventsOf(back!)).toStrictEqual(want)
    /* the fence lists each row on its own line, exactly as stored */
    const fenceLines = fenceOf(page.body).split('\n')
    const rowLines = fenceLines.filter((l) => l.startsWith('    {'))
    expect(rowLines.map((l) => JSON.parse(l.trim().replace(/,$/, '')))).toStrictEqual(want)
    expect(fenceLines).toHaveLength(5 + want.length)
    /* the same set in another order, or with keys assigned in another order,
       renders the same bytes */
    const shuffled = [...rows].reverse().map((r) => Object.fromEntries(Object.entries(r).reverse()))
    expect(renderRecord({ ...rec, events: shuffled as MemoryEvent[] }).body).toBe(page.body)
    /* readable lines above, in the senses voice */
    expect(page.body).toContain('- 7:00 completed — Deep work — 7:00 start (60m, deep)')
    expect(page.body).toContain('- 12:30 rolled — Order lunch')
    expect(page.body).toContain('- nudge guard: passed on')
    expect(page.body).not.toMatch(/missed|overdue|failed/)
  })

  it('a day page round-trips every event field exactly', () => {
    const row: MemoryEvent = {
      id: 'e-all-fields',
      ts: TS - 1,
      kind: 'completed',
      dayKey: DAY,
      by: 'dev-a',
      tag: 'work',
      plannedMin: 75,
      deep: true,
      title: 'Deep review',
      startMin: 540,
      endMin: 615,
      attention: 'background',
    }
    const rec: MemRecord = { rec: 'events', period: DAY, by: BY, events: [row] }
    const { back, warns } = roundTrip(rec)
    expect(warns).toEqual([])
    expect(eventsOf(back!)).toStrictEqual([row])
  })

  it("two devices' pages union without double count", () => {
    const shared = { ...EVENT_CASES.completed, by: 'dev-a' }
    const mine = { ...EVENT_CASES.drift, id: 'e-mine', by: 'dev-a' }
    const theirs = { ...EVENT_CASES.interruption, id: 'e-theirs', by: 'dev-b', ts: TS + 1 }
    const pages: MemRecord[] = [
      { rec: 'events', period: DAY, by: 'dev-a', events: [shared, mine] },
      { rec: 'events', period: DAY, by: 'dev-b', events: [shared, theirs] },
      { rec: 'events', period: DAY, by: 'dev-a', events: [shared, mine] },
    ]
    const parsed = pages.map((page) => parseRecord(renderRecord(page).body))
    expect(mergedEvents(parsed)).toStrictEqual([shared, mine, theirs])
    expect(mergedEvents([...parsed].reverse())).toStrictEqual([shared, mine, theirs])
  })

  it('each device writes its own day and week pages', () => {
    expect(dayLogSlug(DAY, 'dev-a')).not.toBe(dayLogSlug(DAY, 'dev-b'))
    const summary = EVENT_CASES.weekly_summary
    const rec = recordOf(summary, 'dev-b')!
    expect(recordSlug(rec)).toBe('mew/log/2026-w45-dev-b')
    expect(recordSlug(rec)).toBe(weekLogSlug('2026-w45', 'dev-b'))
  })

  it('ISO weeks cross year ends the ISO way', () => {
    expect(isoWeekKey('2026-12-29')).toBe('2026-w53')
    expect(isoWeekKey('2027-01-03')).toBe('2026-w53')
    expect(isoWeekKey('2027-01-04')).toBe('2027-w01')
    expect(isoWeekKey('2025-12-29')).toBe('2026-w01')
    expect(isoWeekKey('2024-12-30')).toBe('2025-w01')
    expect(isoWeekKey('2026-03-02')).toBe('2026-w10')
  })

  it('a retire with no row left (a forgotten learned rule) round-trips as the page alone', () => {
    const rec = retiredRecord('learned_rule', 'the deck', TS, BY)
    const { page, back, warns } = roundTrip(rec)
    expect(warns).toEqual([])
    expect(back).toStrictEqual(rec)
    expect(page.slug).toBe(ruleSlug('the deck'))
    expect(page.body).toContain('the deck — let go of this rule; MEW plans without it now.')
    const pref = retiredRecord('preference', 'time-default:gym', TS, BY)
    expect(roundTrip(pref).back).toStrictEqual(pref)
    expect(renderRecord(pref).slug).toBe('pref/time-default-gym')
  })

  it('chat digests and the meta page round-trip', () => {
    const digest: MemRecord = {
      rec: 'chat_digest',
      day: '2026-12-28',
      lines: ['you: move gym to 7:00', 'mew: moved gym to 7:00'],
      ts: TS,
      by: BY,
    }
    const d = roundTrip(digest)
    expect(d.back).toStrictEqual(digest)
    expect(d.page.slug).toBe('week/2026-12-28-chat')
    expect(d.page.body).toContain('- you: move gym to 7:00')
    const meta: MemRecord = { rec: 'meta', format: 1, brainId: 'b-0001', migratedAt: TS }
    const m = roundTrip(meta)
    expect(m.back).toStrictEqual(meta)
    expect(m.page.slug).toBe(META_SLUG)
    expect(m.page.body).toContain('MEW reads only that block')
  })

  it('the fields a rule row carries beside its payload are fixed per RECORD_V', () => {
    /* A version's list never changes once it ships: an older build sets a
       field it does not list aside, and its reconcile re-sends the page
       without it. A new rule-row field goes in MORE_FIELDS with RECORD_V + 1
       and a new line here; "every rule row MEW writes reads back whole from
       its page" (brain-reconcile.test.ts) fails on a field written without
       one. */
    const FIELDS_OF: Record<number, string[]> = { 1: ['by', 'letGo'] }
    expect(Object.keys(MORE_FIELDS).sort(), `v${RECORD_V}`).toEqual(FIELDS_OF[RECORD_V])
  })

  it('env.more keys outside the whitelist are dropped from pref and rule events', () => {
    /* what MEW writes beside a rule row's payload: by, and letGo on a rule a
       delete in the brain let go. Both come back exactly, with no warning. */
    const own = [
      { ...EVENT_CASES.preference, by: BY },
      { ...EVENT_CASES.forgotten_pref, by: BY },
      { ...EVENT_CASES.learned_rule, by: BY },
      { ...EVENT_CASES.dismissed_rule, by: BY, letGo: true as const },
    ]
    for (const row of own) {
      const { back, warns } = roundTrip(stateRecord(row, BY)!)
      expect(warns, row.kind).toEqual([])
      expect(eventsOf(back!), row.kind).toStrictEqual([row])
    }

    /* anything else a page puts there stays out of the row, with one warning */
    const dressed = {
      tag: 'health' as const,
      title: 'Gym',
      plannedMin: 600,
      deep: true,
      foldedAt: TS,
      summary: { completed: 9, rolled: 0, deepMin: 0, restKept: 0, restSkipped: 0, drifts: 0 },
    }
    for (const row of own) {
      const { back, warns } = roundTrip(stateRecord({ ...row, ...dressed }, BY)!)
      expect(warns, row.kind).toEqual(['record/set-aside'])
      expect(eventsOf(back!), row.kind).toStrictEqual([row])
    }

    /* letGo belongs to a learned rule's dismissal; a pref carries none */
    const prefLetGo = roundTrip(
      stateRecord({ ...EVENT_CASES.forgotten_pref, by: BY, letGo: true }, BY)!
    )
    expect(prefLetGo.warns).toEqual(['record/set-aside'])
    expect(eventsOf(prefLetGo.back!)).toStrictEqual([{ ...EVENT_CASES.forgotten_pref, by: BY }])

    /* a `by` that is not text, and a `more` that is not an object, read as nothing */
    const fence = (more: unknown) =>
      parseRecord(
        `\`\`\`json\n${JSON.stringify({
          ...EVENT_CASES.preference.pref,
          _mew: {
            v: 1,
            rec: 'preference',
            status: 'active',
            key: 'time-default:gym',
            ts: TS,
            by: BY,
            id: 'e-pref',
            day: DAY,
            more,
          },
        })}\n\`\`\``,
        (code) => warns.push(code)
      )
    const warns: string[] = []
    expect(eventsOf(fence({ by: 7 })!)).toStrictEqual([EVENT_CASES.preference])
    expect(eventsOf(fence('by d-other')!)).toStrictEqual([EVENT_CASES.preference])
    expect(warns).toEqual(['record/set-aside', 'record/set-aside'])
  })
})

describe('records: a page carries only the rows that belong to it', () => {
  const OTHER_DAY = '2026-12-30'
  const GYM = { kind: 'time-default', match: 'gym', value: 'starts 07:00', stated: 'gym at 7' }
  const done = (id: string, dayKey = DAY, by = 'dev-b'): MemoryEvent => ({
    id,
    ts: TS,
    kind: 'completed',
    dayKey,
    title: id,
    by,
  })
  const read = (rec: MemRecord) => {
    const warns: string[] = []
    const back = parseRecord(renderRecord(rec).body, (code) => warns.push(code))
    return { back, warns }
  }

  it('a day page carrying a preference row and a row from another day leaves no pref in localPrefState and no row outside its day', () => {
    /* the owner said gym is at 7, then let it go */
    const remembered: MemoryEvent = {
      id: 'p-gym',
      ts: TS,
      kind: 'preference',
      dayKey: DAY,
      by: BY,
      pref: GYM as PrefPayload,
    }
    const forgot: MemoryEvent = {
      id: 'f-gym',
      ts: TS + 1,
      kind: 'forgotten_pref',
      dayKey: DAY,
      by: BY,
      pref: { kind: 'time-default', match: 'gym', value: '', stated: '' },
    }
    const memory = [remembered, forgot]
    expect(localPrefState(memory).live).toEqual([])

    /* a page in the brain under another device's id, holding its day's
       event, a rule row dated 0, and an event of another day */
    const planted: MemoryEvent = {
      id: 'planted',
      ts: 0,
      kind: 'preference',
      dayKey: DAY,
      by: 'dev-b',
      pref: { kind: 'time-default', match: 'gym', value: 'starts 05:00', stated: 'gym at 5' },
    }
    const page: MemRecord = {
      rec: 'events',
      period: DAY,
      by: 'dev-b',
      events: [done('b-1'), planted, done('b-2', OTHER_DAY)],
    }
    const { back, warns } = read(page)
    expect(warns).toEqual(['record/set-aside'])
    expect(back).toStrictEqual({ ...page, events: [done('b-1')] })

    /* the merged day, then the store's merge as rc2 shipped it: the day's
       rows out, the merged rows in */
    const local: MemRecord = { rec: 'events', period: DAY, by: BY, events: [] }
    const merged = mergedEvents([back, local])
    const after = [
      ...memory.filter((event) => !isDayEvent(event) || event.dayKey !== DAY),
      ...merged,
    ]
    expect(localPrefState(after).live).toEqual([])
    expect(localPrefState(after).tombstoned.has('time-default:gym')).toBe(true)
    expect(after.filter((event) => event.dayKey !== DAY)).toEqual([])
    expect(after.map((event) => event.id)).toEqual(['p-gym', 'f-gym', 'b-1'])
  })

  it("a week page keeps that week's summaries; its marks and other rows stay aside", () => {
    const week = isoWeekKey(DAY)
    const summary = {
      ...EVENT_CASES.weekly_summary,
      id: `ws:${week}:dev-b`,
      dayKey: DAY,
      by: 'dev-b',
    }
    const lastWeek = { ...summary, id: 'ws:older:dev-b', dayKey: '2026-12-20' }
    const oddDay = { ...summary, id: 'ws:odd:dev-b', dayKey: `${DAY}-x` }
    const mark: EventMark = { id: 'b-1', day: DAY, by: 'dev-b', revision: 2, state: 'removed' }
    const page: MemRecord = {
      rec: 'weekly_summary',
      period: week,
      by: 'dev-b',
      events: [summary, lastWeek, oddDay, done('b-1')],
      marks: [mark],
    }
    const { back, warns } = read(page)
    expect(warns).toEqual(['record/set-aside'])
    expect(back).toStrictEqual({
      rec: 'weekly_summary',
      period: week,
      by: 'dev-b',
      events: [summary],
    })
  })

  it("a day page keeps only its day's marks, and a restored mark only with that day's event", () => {
    const keep: EventMark = { id: 'b-1', day: DAY, by: 'dev-b', revision: 1, state: 'removed' }
    const back1: EventMark = {
      id: 'b-2',
      day: DAY,
      by: 'dev-b',
      revision: 2,
      state: 'restored',
      event: done('b-2'),
    }
    const aside: EventMark[] = [
      { ...keep, id: 'b-3', day: OTHER_DAY },
      {
        ...back1,
        id: 'b-4',
        event: { ...done('b-4'), kind: 'preference', pref: GYM as PrefPayload },
      },
      { ...back1, id: 'b-5', event: done('b-5', OTHER_DAY) },
      { ...back1, id: 'b-6', event: done('b-7') },
    ]
    const page: MemRecord = {
      rec: 'events',
      period: DAY,
      by: 'dev-b',
      events: [done('b-0')],
      marks: [keep, back1, ...aside],
    }
    const { back, warns } = read(page)
    expect(warns).toEqual(['record/set-aside'])
    expect(back).toStrictEqual({ ...page, marks: [keep, back1] })
    expect(mergedEvents([back]).map((event) => event.id)).toEqual(['b-0', 'b-2'])
  })

  it('every row MEW writes reads back from its page with no warning', () => {
    const week = isoWeekKey(DAY)
    const dayRows = Object.values(EVENT_CASES).filter(isDayEvent)
    expect(dayRows.map((row) => row.kind).sort()).toEqual([
      'completed',
      'drift',
      'interruption',
      'nudge_mute',
      'nudge_outcome',
      'rest_kept',
      'rest_skipped',
      'rolled',
    ])
    const day: MemRecord = {
      rec: 'events',
      period: DAY,
      by: BY,
      events: dayRows.map((row) => ({ ...row, by: BY })),
      marks: [
        {
          id: 'e-back',
          day: DAY,
          by: BY,
          revision: 2,
          state: 'restored',
          event: done('e-back', DAY, BY),
        },
        { id: 'e-gone', day: DAY, by: BY, revision: 1, state: 'removed' },
      ],
    }
    const summaries: MemRecord = {
      rec: 'weekly_summary',
      period: week,
      by: BY,
      events: [
        {
          ...EVENT_CASES.weekly_summary,
          id: `ws:${week}:${BY}`,
          dayKey: DAY,
          by: BY,
          foldedAt: TS,
        },
        { ...EVENT_CASES.weekly_summary, id: `ws:${week}:local`, dayKey: DAY },
      ],
    }
    for (const rec of [day, summaries]) {
      const { back, warns } = read(rec)
      expect(warns, rec.rec).toEqual([])
      expect(back?.rec === rec.rec && back.events.length, rec.rec).toBe(rec.events.length)
      expect(renderRecord(back!).body, rec.rec).toBe(renderRecord(rec).body)
    }
  })
})

describe('records: revisioned merged days', () => {
  const original = { ...EVENT_CASES.completed, by: 'dev-origin' }
  const mark = (
    state: EventMark['state'],
    revision: number,
    by: string,
    withEvent = false
  ): EventMark => ({
    id: original.id,
    day: DAY,
    by,
    revision,
    state,
    ...(state === 'restored' || withEvent ? { event: original } : {}),
  })
  const page = (by: string, events: MemoryEvent[], marks: EventMark[]): MemRecord => ({
    rec: 'events',
    period: DAY,
    by,
    events,
    marks,
  })

  it('marks by revision', () => {
    const removed = page('dev-origin', [original], [mark('removed', 1, 'dev-origin')])
    expect(mergedEvents([removed])).toEqual([])
    const restored = page('dev-undoer', [original], [mark('restored', 2, 'dev-undoer', true)])
    expect(mergedEvents([removed, restored])).toEqual([original])
    const removedAgain = page('dev-undoer', [], [mark('removed', 3, 'dev-undoer')])
    expect(mergedEvents([removed, restored, removedAgain])).toEqual([])
    /* a removal and a restored mark at the same revision keep the event */
    const sameRevision = page('dev-other', [original], [mark('restored', 3, 'dev-other', true)])
    expect(mergedEvents([removed, restored, removedAgain, sameRevision])).toEqual([original])
  })

  it('two concurrent removals of one id', () => {
    const a = page('dev-a', [original], [mark('removed', 1, 'dev-a')])
    const b = page('dev-b', [], [mark('removed', 1, 'dev-b')])
    expect(mergedEvents([a, b])).toEqual([])
  })

  it('an offline removal that missed a restore', () => {
    const offline = page('dev-offline', [original], [mark('removed', 1, 'dev-offline')])
    const restored = page('dev-restorer', [original], [mark('restored', 2, 'dev-restorer', true)])
    expect(mergedEvents([offline, restored])).toEqual([original])
    const afterSync = page('dev-offline', [], [mark('removed', 3, 'dev-offline')])
    expect(mergedEvents([offline, restored, afterSync])).toEqual([])
  })

  it('merged day, which copy is read', () => {
    const edited = { ...original, title: 'a copy edited elsewhere' }
    expect(
      mergedEvents([page('dev-adopter', [edited], []), page('dev-origin', [original], [])])
    ).toEqual([original])

    const oldSummary: MemoryEvent = {
      ...EVENT_CASES.weekly_summary,
      by: 'dev-gone',
      foldedAt: 100,
      summary: { ...EVENT_CASES.weekly_summary.summary!, completed: 1 },
    }
    const newSummary: MemoryEvent = {
      ...oldSummary,
      foldedAt: 200,
      summary: { ...oldSummary.summary!, completed: 2 },
    }
    expect(
      mergedEvents([
        { rec: 'weekly_summary', period: '2026-w45', by: 'dev-a', events: [oldSummary] },
        { rec: 'weekly_summary', period: '2026-w45', by: 'dev-b', events: [newSummary] },
      ])
    ).toEqual([newSummary])

    const fromA = { ...original, title: 'page A' }
    const fromB = { ...original, title: 'page B' }
    expect(mergedEvents([page('dev-b', [fromB], []), page('dev-a', [fromA], [])])).toEqual([fromA])
  })

  it('revision marks round-trip with the restored event', () => {
    const rec = page('dev-undoer', [original], [mark('restored', 2, 'dev-undoer', true)])
    expect(roundTrip(rec).back).toStrictEqual(rec)
  })
})

describe('records: rc1 compatibility', () => {
  it('an rc1 parser still reads an active v1 pref', () => {
    for (const p of Object.values(PREF_CASES)) {
      const page = renderRecord(stateRecord(ev('e1', 'preference', { pref: p }), BY)!)
      /* rc1 lists pref pages by the 'preference' tag, then parses each body */
      expect(page.tags).toContain('preference')
      const got = rc1ParsePrefBody(throughGbrain(recordMarkdown(page)))
      expect(got, p.kind).not.toBeNull()
      const { _mew, ...payload } = got as PrefPayload & { _mew?: unknown }
      expect(_mew).toBeDefined()
      expect(payload).toStrictEqual(p)
    }
  })

  it('a retired record is skipped by rc1', () => {
    const forgot = renderRecord(stateRecord(EVENT_CASES.forgotten_pref, BY)!)
    const bare = renderRecord(retiredRecord('preference', 'time-default:gym', TS, BY))
    for (const page of [forgot, bare]) {
      /* still tagged preference (tags are add-only), so rc1 lists it… */
      expect(page.tags).toContain('preference')
      /* …and skips it, because nothing sits at the top level but _mew */
      expect(rc1ParsePrefBody(page.body)).toBeNull()
      expect(Object.keys(JSON.parse(fenceOf(page.body)))).toEqual(['_mew'])
      /* this build reads it as retired, not as a pref */
      expect(parsePrefBody(page.body)).toBeNull()
    }
    /* the forget keeps its row's payload, tucked inside _mew */
    expect(eventsOf(parseRecord(forgot.body)!)).toStrictEqual([EVENT_CASES.forgotten_pref])
    /* a dismissal is the same shape */
    const dismissed = renderRecord(stateRecord(EVENT_CASES.dismissed_rule, BY)!)
    expect(Object.keys(JSON.parse(fenceOf(dismissed.body)))).toEqual(['_mew'])
  })

  it('this build still reads an rc1 pref page', () => {
    const p = PREF_CASES.ordering
    expect(parsePrefBody(prefPage(p).body!)).toStrictEqual(p)
    const { out, warns } = warnsOf(prefPage(p).body!)
    expect(out).toBeNull()
    expect(warns.map(([c]) => c)).toEqual(['record/no-envelope'])
  })

  it('senses pages stay byte-for-byte what rc1 wrote while the switch is off', () => {
    const p: PrefPayload = {
      kind: 'time-default',
      match: 'gym',
      value: 'starts 07:00',
      stated: ' gym is always 7am ',
    }
    expect(prefPage(p)).toStrictEqual({
      slug: 'pref/time-default-gym',
      type: 'pref',
      tags: ['mew', 'preference', 'time-default'],
      body:
        'gym → starts 07:00\n\nstated: "gym is always 7am"\n\n```json\n' +
        '{"kind":"time-default","match":"gym","value":"starts 07:00","stated":" gym is always 7am "}' +
        '\n```\n',
    })
    expect(forgottenPrefPage(p)).toStrictEqual({
      slug: 'pref/time-default-gym',
      type: 'pref',
      tags: ['mew', 'forgotten-preference', 'time-default'],
      body: 'gym — let go of this rule; MEW no longer applies it.\n',
    })
    expect(
      learnedRulePage({ match: 'The deck!', durationMin: 90, attention: 'background' })
    ).toStrictEqual({
      slug: 'rule/the-deck',
      type: 'pref',
      tags: ['mew', 'learned', 'rule'],
      body:
        'The deck! → 90m · background\n\nlearned from what you repeatedly do, confirmed by you\n\n```json\n' +
        '{"match":"The deck!","durationMin":90,"attention":"background"}\n```\n',
    })
  })
})

describe('records: the hash', () => {
  it('whitespace edits keep the hash', () => {
    for (const row of [EVENT_CASES.preference, EVENT_CASES.learned_rule, EVENT_CASES.completed]) {
      const page = renderRecord(recordOf(row, BY)!)
      const fence = fenceOf(page.body)
      expect(recordHash(page.body)).toBe(page.hash)
      const swap = (next: string) => page.body.replace(fence, () => next)
      /* compacted, re-indented, CRLF line ends, keys reordered */
      const compact = swap(JSON.stringify(JSON.parse(fence)))
      const wide = swap(JSON.stringify(JSON.parse(fence), null, 4)).replace(/\n/g, '\r\n')
      const reordered = swap(
        JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(fence)).reverse()), null, 1)
      )
      /* the readable lines reworded by a person */
      const reworded = `${page.body.split('\n')[0]} (edited by hand)\n\nmore notes\n${page.body}`
      for (const body of [compact, wide, reordered, reworded])
        expect(recordHash(body)).toBe(page.hash)
      expect(parseRecord(wide)).toStrictEqual(parseRecord(page.body))
    }
  })

  it('a changed value changes the hash', () => {
    const page = renderRecord(recordOf(EVENT_CASES.preference, BY)!)
    const edited = page.body.replace('"value": "7:00"', '"value": "7:30"')
    expect(edited).not.toBe(page.body)
    expect(recordHash(edited)).not.toBe(page.hash)
    expect(recordHash('no fence')).toBeNull()
  })

  it('the hash is over canonical JSON', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: null }], u: undefined })).toBe(
      '{"a":[{"c":null,"d":2}],"b":1}'
    )
  })

  it('the same row rendered by two devices has one hash', () => {
    for (const row of Object.values(EVENT_CASES)) {
      const here = renderRecord(recordOf(row, 'dev-a')!)
      const there = renderRecord(recordOf(row, 'dev-b')!)
      /* the pages do name their renderer … */
      expect(fenceOf(here.body), row.kind).not.toBe(fenceOf(there.body))
      /* … and the hash, of what the record says, is one */
      expect(there.hash, row.kind).toBe(here.hash)
      expect(recordHash(there.body), row.kind).toBe(here.hash)
    }
    const retired = (by: string) => renderRecord(retiredRecord('learned_rule', 'gym', 1_000, by))
    expect(retired('dev-b').hash).toBe(retired('dev-a').hash)
    /* a changed value still changes it */
    const moved = {
      ...EVENT_CASES.preference,
      pref: { ...EVENT_CASES.preference.pref!, value: '7:30' },
    }
    expect(renderRecord(recordOf(moved, 'dev-b')!).hash).not.toBe(
      renderRecord(recordOf(EVENT_CASES.preference, 'dev-a')!).hash
    )
  })

  it("an event's origin device round-trips and counts in the hash", () => {
    for (const row of [EVENT_CASES.preference, EVENT_CASES.dismissed_rule, EVENT_CASES.completed]) {
      const mine = { ...row, by: 'dev-a' }
      const theirs = { ...row, by: 'dev-b' }
      const { page, back, warns } = roundTrip(recordOf(mine, 'dev-a')!)
      expect(warns, row.kind).toEqual([])
      expect(eventsOf(back!), row.kind).toStrictEqual([mine])
      /* the same row created elsewhere is a different row */
      expect(renderRecord(recordOf(theirs, 'dev-a')!).hash, row.kind).not.toBe(page.hash)
    }
    /* a row with a non-string origin is not a row */
    const day = renderRecord(recordOf(EVENT_CASES.completed, BY)!)
    const warns: string[] = []
    const bent = day.body.replace('"dayKey":', '"by":7,"dayKey":')
    expect(bent).not.toBe(day.body)
    expect(parseRecord(bent, (c) => warns.push(c))).toBeNull()
    expect(warns).toEqual(['record/bad-shape'])
  })
})

describe('records: broken pages', () => {
  const good = renderRecord(recordOf(EVENT_CASES.preference, BY)!).body
  const fence = fenceOf(good)

  it('a broken fence returns null with a named warning', () => {
    const cases: [string, RecordWarning][] = [
      [good.replace(fence, '{"kind": "time-default", "match": '), 'record/broken-fence'],
      [good.replace(/\n```\n$/, '\n'), 'record/broken-fence'],
      ['gym → 7:00, written by hand', 'record/no-fence'],
      [good.replace('"v": 1', '"v": 2'), 'record/newer-version'],
      [good.replace('"status": "active"', '"status": "paused"'), 'record/bad-shape'],
      [good.replace('"match": "gym"', '"match": 7'), 'record/bad-shape'],
      [good.replace(fence, '[1, 2]'), 'record/bad-shape'],
      [good.replace(fence, '{"_mew": {"v": 1, "rec": "mood"}}'), 'record/bad-shape'],
      [
        renderRecord(recordOf(EVENT_CASES.completed, BY)!).body.replace('"id":"e-completed",', ''),
        'record/bad-shape',
      ],
    ]
    for (const [body, code] of cases) {
      const { out, warns } = warnsOf(body)
      expect(out, code).toBeNull()
      expect(
        warns.map(([c]) => c),
        code
      ).toEqual([code])
      expect(warns[0][1].length, code).toBeGreaterThan(0)
    }
  })

  it('backticks, timeline markers and line breaks in a payload cannot break the page', () => {
    const p: PrefPayload = {
      kind: 'fact',
      match: 'notes ```json',
      value: '<!-- timeline -->',
      stated: 'one\n```\n---\n## Timeline\n<!-- timeline -->\n"quoted" \\ back',
    }
    const row = ev('e-hostile', 'preference', { pref: p })
    const { page, back, warns } = roundTrip(stateRecord(row, BY)!)
    expect(warns).toEqual([])
    expect(eventsOf(back!)).toStrictEqual([row])
    const lines = page.body.split('\n')
    /* exactly one fence opener, and no line gbrain would split the page at */
    expect(lines.filter((l) => l.trim() === '```json')).toHaveLength(1)
    for (const l of lines) {
      expect(l.trim()).not.toMatch(/^(<!--\s*timeline\s*-->|---(\s+timeline\s+---)?)$/i)
    }
    expect(rc1ParsePrefBody(page.body)).toMatchObject(p)
  })
})

/** gbrain's built-in junk patterns, verbatim from src/core/content-sanity.ts
    at the pin (eefe8b5). put_page hard-fails when one matches the title or the
    body's first 2048 bytes. Copied here, not imported, so the test checks the
    codec against gbrain rather than against itself. */
const GBRAIN_JUNK: { pattern: RegExp; applies_to: 'both' | 'body' | 'title' }[] = [
  { pattern: /attention required.*cloudflare/i, applies_to: 'both' },
  {
    pattern: /just a moment\.\.\.[\s\S]{0,500}cdn-cgi\/challenge-platform/i,
    applies_to: 'body',
  },
  { pattern: /cloudflare ray id:/i, applies_to: 'body' },
  { pattern: /^\s*access denied\b/im, applies_to: 'both' },
  {
    pattern: /verify you are (a )?human|captcha required|please complete the security check/i,
    applies_to: 'both',
  },
  {
    pattern:
      /^(403|404|500|502|503|error \d{3}|page not found|forbidden|access denied|service unavailable|robot check|verify you are human)\s*$/i,
    applies_to: 'title',
  },
  { pattern: /^just a moment\.{0,3}$/i, applies_to: 'title' },
]

function gbrainWouldBlock(page: RecordPage): string[] {
  const head = throughGbrain(recordMarkdown(page)).slice(0, 2048)
  return GBRAIN_JUNK.filter(
    ({ pattern, applies_to }) =>
      (applies_to !== 'body' && pattern.test(page.title)) ||
      (applies_to !== 'title' && pattern.test(head))
  ).map(({ pattern }) => String(pattern))
}

describe('records: a rule keeps its identity', () => {
  it('a rule whose match was edited in gbrain is reported and left as it is', () => {
    const cases = [
      renderRecord(recordOf(EVENT_CASES.preference, BY)!),
      renderRecord(recordOf(EVENT_CASES.learned_rule, BY)!),
      renderRecord(recordOf(EVENT_CASES.forgotten_pref, BY)!),
      renderRecord(recordOf(EVENT_CASES.dismissed_rule, BY)!),
    ]
    for (const page of cases) {
      const fence = JSON.parse(fenceOf(page.body)) as Record<string, unknown> & {
        _mew: Record<string, unknown>
      }
      const payload = (fence._mew.payload ?? fence) as { match: string }
      payload.match = 'swim'
      const edited = page.body.replace(fenceOf(page.body), () => JSON.stringify(fence, null, 2))
      const warns: string[] = []
      expect(
        parseRecord(edited, (c) => warns.push(c)),
        page.slug
      ).toBeNull()
      expect(warns, page.slug).toEqual(['record/key-changed'])
    }
    /* the rc1-compatible reader leaves it too */
    const pref = cases[0]
    const fence = JSON.parse(fenceOf(pref.body)) as { match: string }
    fence.match = 'swim'
    expect(
      prefFromBody(pref.body.replace(fenceOf(pref.body), () => JSON.stringify(fence)))
    ).toBeNull()
  })

  it('an edit that keeps the rule (its value, or the case of its match) reads back', () => {
    const page = renderRecord(recordOf(EVENT_CASES.preference, BY)!)
    const fence = JSON.parse(fenceOf(page.body)) as { match: string; value: string }
    fence.value = '7:30'
    fence.match = fence.match.toUpperCase()
    const warns: string[] = []
    const back = parseRecord(
      page.body.replace(fenceOf(page.body), () => JSON.stringify(fence, null, 2)),
      (c) => warns.push(c)
    )
    expect(warns).toEqual([])
    expect(eventsOf(back!)[0].pref).toMatchObject({ value: '7:30', match: fence.match })
  })
})

describe("records: gbrain's content gate", () => {
  const PHRASES = [
    'access denied',
    'Access Denied for the gym',
    'verify you are human',
    'please verify you are a human first',
    'captcha required',
    'please complete the security check',
    'cloudflare ray id: 12345',
    'attention required by cloudflare',
    'just a moment... then cdn-cgi/challenge-platform',
    'Forbidden',
    '404',
    'page not found',
  ]

  it('text a person types can never make a record unwritable', () => {
    for (const phrase of PHRASES) {
      const rows: MemoryEvent[] = [
        ev('g1', 'preference', {
          pref: { kind: 'fact', match: phrase, value: phrase, stated: `${phrase}\n${phrase}` },
        }),
        ev('g2', 'learned_rule', { rule: { match: phrase, stated: phrase } }),
        ev('g3', 'dismissed_rule', { rule: { match: phrase } }),
        ev('g4', 'forgotten_pref', {
          pref: { kind: 'fact', match: phrase, value: '', stated: '' },
        }),
        ev('g5', 'completed', { title: phrase, startMin: 420, plannedMin: 30 }),
      ]
      const recs: MemRecord[] = [
        ...rows.map((r) => recordOf(r, BY)!),
        retiredRecord('learned_rule', phrase, TS, BY),
        { rec: 'chat_digest', day: DAY, lines: [phrase, `you: ${phrase}`], ts: TS, by: BY },
      ]
      for (const rec of recs) {
        const { page, back, warns } = roundTrip(rec)
        expect(gbrainWouldBlock(page), `${rec.rec} · ${phrase}`).toEqual([])
        /* and the record still comes back exact */
        expect(warns, phrase).toEqual([])
        expect(back, `${rec.rec} · ${phrase}`).toStrictEqual(
          rec.rec === 'events' ? { ...rec, events: [...rec.events] } : rec
        )
      }
    }
  })

  it('a gate phrase stays exact in the record and reads the same on the page', () => {
    const p: PrefPayload = {
      kind: 'fact',
      match: 'captcha required',
      value: 'verify you are human',
      stated: 'access denied',
    }
    const page = renderRecord(stateRecord(ev('g', 'preference', { pref: p }), BY)!)
    /* inside the fence the space is \u0020, which JSON reads as a space */
    expect(fenceOf(page.body)).toContain('"captcha\\u0020required"')
    expect(prefFromBody(page.body)).toStrictEqual(p)
    expect(rc1ParsePrefBody(page.body)).toMatchObject(p)
    /* above it, a no-break space: the same words to a reader */
    expect(page.body).toContain('captcha\u00a0required → verify\u00a0you are human')
    /* the hash is over the parsed record, so the escape does not move it */
    expect(recordHash(page.body)).toBe(
      renderRecord(stateRecord(ev('g', 'preference', { pref: { ...p } }), BY)!).hash
    )
  })

  it('frontmatter carries only type, title and tags (never an id)', () => {
    const md = recordMarkdown(renderRecord(recordOf(EVENT_CASES.preference, BY)!))
    const front = md.split('\n---\n')[0].split('\n').slice(1)
    expect(front.map((l) => l.split(':')[0])).toEqual(['type', 'title', 'tags'])
  })
})

describe('records: slugs', () => {
  const slugOf = (p: PrefPayload) =>
    recordSlug(stateRecord(ev('x', 'preference', { pref: p }), BY)!)
  const at = (kind: PrefPayload['kind'], match: string) =>
    slugOf(pref({ kind, match, value: 'v', stated: 's' }))

  it('match strings that slugify the same get distinct slugs', () => {
    /* the plain spelling keeps today's slug; every other spelling is suffixed */
    expect(prefSlug(pref({ kind: 'flexibility', match: 'deep-work' }))).toBe(
      prefSlug(pref({ kind: 'flexibility', match: 'deep work' }))
    )
    const plain = at('flexibility', 'deep work')
    const hyphen = at('flexibility', 'deep-work')
    const loud = at('flexibility', 'Deep Work!')
    expect(plain).toBe('pref/flexibility-deep-work')
    expect(hyphen).toMatch(/^pref\/flexibility-deep-work--[0-9a-f]{6}$/)
    expect(loud).toMatch(/^pref\/flexibility-deep-work--[0-9a-f]{6}$/)
    expect(new Set([plain, hyphen, loud]).size).toBe(3)

    /* the same rule in another case or with edge spaces is the same key, so the same page */
    expect(at('flexibility', '  Deep Work ')).toBe(plain)
    expect(at('flexibility', 'deep work!')).toBe(loud)

    /* two 70-char matches sharing their first 64 chars; their older pages
       are told apart the same way, at the record's own slug (task 242) */
    const shared = 'a'.repeat(64)
    const long1 = at('fact', `${shared} first`)
    const long2 = at('fact', `${shared} second`)
    expect(prefSlug(pref({ kind: 'fact', match: `${shared} first` }))).toBe(long1)
    expect(prefSlug(pref({ kind: 'fact', match: `${shared} second` }))).toBe(long2)
    expect(long1).not.toBe(long2)
    expect(long1).toMatch(/^pref\/fact-a{64}--[0-9a-f]{6}$/)

    /* matches with nothing sluggable */
    expect(at('fact', '☕')).not.toBe(at('fact', '🍵'))
    expect(at('fact', '☕')).toMatch(/^pref\/fact---[0-9a-f]{6}$/)

    /* a date keeps its plain slug: a hyphen between digits reads as itself */
    expect(at('fact', '2026-12-29')).toBe('pref/fact-2026-12-29')
    expect(at('fact', '2026 12 29')).toMatch(/^pref\/fact-2026-12-29--[0-9a-f]{6}$/)

    /* learned rules: the exact match is the key */
    const rule = (match: string) =>
      recordSlug(stateRecord(ev('r', 'learned_rule', { rule: { match } }), BY)!)
    expect(rule('the deck')).toBe('rule/the-deck')
    expect(rule('the deck')).toBe(ruleSlug('the deck'))
    expect(rule('the-deck')).toMatch(/^rule\/the-deck--[0-9a-f]{6}$/)
    expect(rule('1:1 with dana')).toMatch(/^rule\/1-1-with-dana--[0-9a-f]{6}$/)
  })

  it('every device derives the same slug from the key alone, and plain never meets suffixed', () => {
    const keys = [
      'gym',
      'gym!',
      'Gym?',
      'deep work',
      'deep-work',
      'deep  work',
      '7:00',
      '2026-12-29',
    ]
    const slugs = keys.map((k) => at('time-default', k))
    /* pure: computing again, in another order, gives the same answer */
    expect([...keys].reverse().map((k) => at('time-default', k))).toEqual([...slugs].reverse())
    /* distinct keys get distinct slugs */
    const distinctKeys = new Set(keys.map((k) => k.trim().toLowerCase()))
    expect(new Set(slugs).size).toBe(distinctKeys.size)
    /* only the plain spellings keep a plain slug; the rest carry "--", which
       slugify never emits, so the two sets can never meet */
    expect(slugs.filter((sl) => !sl.includes('--'))).toEqual([
      'pref/time-default-gym',
      'pref/time-default-deep-work',
      'pref/time-default-2026-12-29',
    ])
    /* retired and active records of one key share the page */
    expect(recordSlug(retiredRecord('preference', 'time-default:gym!', TS, BY))).toBe(
      at('time-default', 'gym!')
    )
  })
})

describe('records: values YAML would bend', () => {
  it('date-like and time-like strings (2026-12-29, 7:00) survive unchanged', () => {
    const p = pref({
      kind: 'fact',
      match: '2026-12-29',
      value: '7:00',
      stated: '7:00 on 2026-12-29, yes, on, no, null, 0x1F, 1e3, ~',
      spec: { t: 'anchor', atMin: 420, toleranceMin: 0, until: '2027-01-01', at: '07:00' },
    })
    const row = ev('e-dates', 'preference', { pref: p })
    const { page, back } = roundTrip(stateRecord(row, BY)!)
    expect(eventsOf(back!)).toStrictEqual([row])
    expect(rc1ParsePrefBody(page.body)).toMatchObject(p)
    /* the frontmatter quotes every value, so YAML reads strings */
    const md = recordMarkdown(page)
    expect(md).toContain('title: "2026-12-29 → 7:00"')
    expect(md).toContain('type: "pref"')
    expect(md).toContain('tags: ["mew", "mew-record", "preference", "fact"]')
    expect(page.title).toBe('2026-12-29 → 7:00')

    const rule = ev('e-rule-time', 'learned_rule', { rule: { match: '7:00', durationMin: 30 } })
    expect(eventsOf(roundTrip(stateRecord(rule, BY)!).back!)).toStrictEqual([rule])
    const day = ev('e-day', 'completed', { title: '2026-12-29', startMin: 420, plannedMin: 30 })
    expect(eventsOf(roundTrip(recordOf(day, BY)!).back!)).toStrictEqual([day])
  })
})
