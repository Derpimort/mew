/* MEMORY S3, the pure half of the outbox: which page each row lives on,
   what a page holds, when a changed page is due and in what order a drain
   sends. */
import { describe, expect, it } from 'vitest'
import {
  BACKOFF_MAX_MS,
  LOG_DEBOUNCE_MS,
  PAGE_OF,
  STATE_DEBOUNCE_MS,
  backoffMs,
  debounceFor,
  drainPlan,
  isoWeekKey,
  planMigrate,
  planReconcile,
  refOf,
  refsOf,
  remark,
  datedId,
  rowsFor,
  type PageRef,
  type StateSide,
} from '../memorySync'
import type { MemoryEvent } from '../types'

const row = (id: string, kind: MemoryEvent['kind'], extra: Partial<MemoryEvent> = {}) =>
  ({ id, ts: 1, kind, dayKey: '2026-06-10', ...extra }) as MemoryEvent
const gym = { kind: 'time-default', match: 'gym', value: 'starts 07:00', stated: '' } as const

describe('which page a row lives on', () => {
  it('every rulebook row keys by its rule; every log row by its day or week', () => {
    expect(refOf(row('a', 'preference', { pref: gym }))).toEqual({
      rec: 'preference',
      key: 'time-default:gym',
    })
    /* a forget lands on the same page as the remember it retires */
    expect(refOf(row('b', 'forgotten_pref', { pref: { ...gym, value: '' } }))).toEqual(
      refOf(row('a', 'preference', { pref: gym }))
    )
    expect(refOf(row('c', 'dismissed_rule', { rule: { match: 'gym' } }))).toEqual({
      rec: 'learned_rule',
      key: 'gym',
    })
    expect(refOf(row('d', 'drift'))).toEqual({ rec: 'events', day: '2026-06-10' })
    expect(refOf(row('e', 'weekly_summary', { dayKey: '2026-12-29' }))).toEqual({
      rec: 'weekly_summary',
      week: '2026-w53',
    })
    /* a rulebook row with nothing to key it by has no page */
    expect(refOf(row('f', 'preference'))).toBeNull()
  })

  it('every memory kind has a page', () => {
    for (const kind of Object.keys(PAGE_OF) as MemoryEvent['kind'][])
      expect(PAGE_OF[kind]).toMatch(/^(preference|learned_rule|events|weekly_summary)$/)
  })

  it('ISO weeks cross the year the way ISO does', () => {
    expect(isoWeekKey('2026-12-29')).toBe('2026-w53')
    expect(isoWeekKey('2025-12-29')).toBe('2026-w01')
    expect(isoWeekKey('2027-01-03')).toBe('2026-w53')
    expect(isoWeekKey('2027-01-04')).toBe('2027-w01')
  })

  it('refsOf names each page once, in first-seen order', () => {
    const rows = [
      row('a', 'completed'),
      row('b', 'learned_rule', { rule: { match: 'gym' } }),
      row('c', 'drift'),
      row('d', 'learned_rule', { rule: { match: 'gym' } }),
    ]
    expect(refsOf(rows)).toEqual([
      { rec: 'events', day: '2026-06-10' },
      { rec: 'learned_rule', key: 'gym' },
    ])
  })
})

describe('what a page holds', () => {
  const memory = [
    row('r1', 'learned_rule', { rule: { match: 'gym', durationMin: 30 } }),
    row('x', 'completed'),
    row('r2', 'learned_rule', { rule: { match: 'gym', durationMin: 45 } }),
    row('y', 'drift', { dayKey: '2026-06-11' }),
    row('s', 'weekly_summary', { dayKey: '2026-06-08' }),
  ]

  it('a rulebook page holds the newest row for its rule, or none (retired)', () => {
    expect(rowsFor({ rec: 'learned_rule', key: 'gym' }, memory, 'd-here').map((e) => e.id)).toEqual(
      ['r2']
    )
    expect(rowsFor({ rec: 'learned_rule', key: 'swim' }, memory, 'd-here')).toEqual([])
    expect(rowsFor({ rec: 'preference', key: 'learned_rule:gym' }, memory, 'd-here')).toEqual([])
  })

  it("a log page holds this device's own rows: created here, or from before origins", () => {
    const mixed = [
      row('mine', 'completed', { by: 'd-here' }),
      row('old', 'drift'),
      row('theirs', 'completed', { by: 'd-there' }),
      row('sum-theirs', 'weekly_summary', { dayKey: '2026-06-08', by: 'd-there' }),
    ]
    expect(rowsFor({ rec: 'events', day: '2026-06-10' }, mixed, 'd-here').map((e) => e.id)).toEqual(
      ['mine', 'old']
    )
    /* a row from before origins is the local device's own, wherever it is read */
    expect(
      rowsFor({ rec: 'events', day: '2026-06-10' }, mixed, 'd-there').map((e) => e.id)
    ).toEqual(['old', 'theirs'])
    expect(rowsFor({ rec: 'weekly_summary', week: '2026-w24' }, mixed, 'd-here')).toEqual([])
    /* a rulebook page is shared: the newest row decides, wherever it was made */
    const rules = [
      row('r1', 'learned_rule', { rule: { match: 'gym' }, by: 'd-here' }),
      row('r2', 'learned_rule', { rule: { match: 'gym', durationMin: 45 }, by: 'd-there' }),
    ]
    expect(rowsFor({ rec: 'learned_rule', key: 'gym' }, rules, 'd-here').map((e) => e.id)).toEqual([
      'r2',
    ])
  })

  it("DS-1: no page holds the demo week's history, on this device's pages or as adopted rows", () => {
    const demo = [
      row('seed-a', 'completed', { by: 'd-here' }),
      row('seed-b', 'rolled'),
      row('seed-c', 'completed', { by: 'd-gone' }),
      row('seed-s', 'weekly_summary', { dayKey: '2026-06-08' }),
      row('mine', 'completed', { by: 'd-here' }),
    ]
    const noPages = new Set<string>()
    expect(
      rowsFor({ rec: 'events', day: '2026-06-10' }, demo, 'd-here', noPages).map((e) => e.id)
    ).toEqual(['mine'])
    expect(rowsFor({ rec: 'weekly_summary', week: '2026-w24' }, demo, 'd-here')).toEqual([])
    /* and a day only the demo filled names no page at all */
    expect(refsOf(demo.slice(0, 4))).toEqual([])
    expect(refsOf(demo)).toEqual([{ rec: 'events', day: '2026-06-10' }])
  })

  it('a log page holds every row of its day or week', () => {
    expect(
      rowsFor({ rec: 'events', day: '2026-06-10' }, memory, 'd-here').map((e) => e.id)
    ).toEqual(['x'])
    expect(
      rowsFor({ rec: 'weekly_summary', week: '2026-w24' }, memory, 'd-here').map((e) => e.id)
    ).toEqual(['s'])
  })
})

describe('when a changed page goes', () => {
  const at = (ref: PageRef, dueAt: number) => ({ ref, dueAt })
  const rule: PageRef = { rec: 'learned_rule', key: 'gym' }
  const day: PageRef = { rec: 'events', day: '2026-06-10' }
  const week: PageRef = { rec: 'weekly_summary', week: '2026-w24' }

  it('a rule within seconds, a day within a minute', () => {
    expect(debounceFor(rule)).toBe(STATE_DEBOUNCE_MS)
    expect(debounceFor(day)).toBe(LOG_DEBOUNCE_MS)
    expect(STATE_DEBOUNCE_MS).toBe(2_000)
    expect(LOG_DEBOUNCE_MS).toBe(60_000)
  })

  it('a page marked again inside its window keeps the first due time', () => {
    const m = (markedAt: number, dueAt: number, attempts = 0) => ({ markedAt, dueAt, attempts })
    expect(remark(undefined, m(0, 2_000))).toEqual(m(0, 2_000))
    expect(remark(m(0, 2_000), m(1_500, 3_500))).toEqual(m(1_500, 2_000))
    /* its due time passed (the page is going): the change starts a new window */
    expect(remark(m(0, 2_000), m(2_500, 4_500))).toEqual(m(2_500, 4_500))
    /* waiting out a backoff: the change goes at whichever comes first, counted afresh */
    expect(remark(m(0, 60_000, 5), m(3_000, 5_000))).toEqual(m(3_000, 5_000, 0))
  })

  it('backoff doubles from a second to five minutes', () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([1_000, 2_000, 4_000, 8_000])
    expect(backoffMs(40)).toBe(BACKOFF_MAX_MS)
    expect(BACKOFF_MAX_MS).toBe(300_000)
  })

  it('a drain sends what is due: the week, then the rulebook, then the days', () => {
    const rows = [at(day, 10), at(rule, 30), at(week, 20), at(rule, 99)]
    expect(drainPlan(rows, 50)).toEqual([at(week, 20), at(rule, 30), at(day, 10)])
    expect(drainPlan(rows, 50, true)).toEqual([
      at(week, 20),
      at(rule, 30),
      at(rule, 99),
      at(day, 10),
    ])
  })
})

describe('what wins, page by page (MEMORY S4)', () => {
  const T = (iso: string) => Date.parse(iso)
  const pref = (id: string, ts: number, value: string, kind: MemoryEvent['kind'] = 'preference') =>
    row(id, kind, { ts, pref: { ...gym, value } })
  const learned = (id: string, ts: number, kind: MemoryEvent['kind'] = 'learned_rule') =>
    row(id, kind, {
      ts,
      rule: { match: 'deep work', ...(kind === 'learned_rule' ? { durationMin: 90 } : {}) },
    })
  const side = (
    hash: string,
    event: MemoryEvent | null,
    status: StateSide['status'] = 'active',
    ts = event?.ts ?? 0
  ): StateSide => ({ hash, ts, status, event })
  const page = (s: StateSide, updatedAt = '2026-06-10T12:00:00.000Z') => ({ page: s, updatedAt })

  const P0 = pref('p0', 100, 'starts 07:00')
  const here = side('h-here', P0)
  const base = { hash: 'h-here', ts: 100 }

  describe('a preference', () => {
    it('brain → here: an edit MEW made elsewhere is taken as written', () => {
      const P1 = pref('p1', 200, 'starts 08:00')
      expect(planReconcile(base, here, page(side('h-brain', P1)))).toEqual({
        do: 'adopt',
        event: P1,
        at: 200,
      })
    })

    it('brain → here: a hand edit keeps the old ts, so it is dated by when the brain stored it, with an id of its own', () => {
      const edited = pref('p0', 100, 'starts 08:00')
      const at = T('2026-06-10T12:00:00.000Z')
      expect(planReconcile(base, here, page(side('h-brain', edited)))).toEqual({
        do: 'adopt',
        event: { ...edited, id: `p0~${at.toString(36)}`, ts: at },
        at,
      })
    })

    it('brain → here: a forget made elsewhere is taken, as a forget', () => {
      const F = pref('f1', 300, '', 'forgotten_pref')
      expect(planReconcile(base, here, page(side('h-brain', F, 'retired')))).toEqual({
        do: 'adopt',
        event: F,
        at: 300,
      })
    })

    it("brain → here: this device's own late page of a row it still holds is no edit; the newer row goes again (task 77)", () => {
      /* landed here: 08:00 (p1). A tab whose seat moved sent 07:00 (p0, a
         row this device still holds as it is) before it heard, and it
         landed after p1 */
      const P1 = pref('p1', 200, 'starts 08:00')
      const now = side('h-now', P1)
      const landed = { hash: 'h-now', ts: 200 }
      const stale = { ...page(side('h-here', P0)), late: true }
      expect(planReconcile(landed, now, stale)).toEqual({ do: 'push' })
      /* the same page edited by hand, or another device's (its undo): weighed
         as before, dated by when the brain stored it */
      const at = T('2026-06-10T12:00:00.000Z')
      expect(planReconcile(landed, now, page(side('h-here', P0)))).toEqual({
        do: 'adopt',
        event: { ...P0, id: `p0~${at.toString(36)}`, ts: at },
        at,
      })
      /* a late page newer than what this device holds is the newer edit */
      const later = { ...page(side('h-later', pref('p2', 300, 'starts 09:00'))), late: true }
      expect(planReconcile(landed, now, later)).toMatchObject({ do: 'adopt', at: 300 })
    })

    it('here → brain: a change made here since the last sync goes', () => {
      const mine = side('h-mine', pref('p2', 300, 'starts 06:30'))
      expect(planReconcile(base, mine, page(side('h-here', P0)))).toEqual({ do: 'push' })
    })

    it('here → brain: a forget made here goes', () => {
      const forgot = side('h-forgot', pref('f2', 300, '', 'forgotten_pref'), 'retired')
      expect(planReconcile(base, forgot, page(side('h-here', P0)))).toEqual({ do: 'push' })
    })

    it('both changed: the newer edit wins, either way', () => {
      const mine = side('h-mine', pref('p2', 300, 'starts 06:30'))
      const newer = pref('p3', 400, 'starts 09:00')
      expect(planReconcile(base, mine, page(side('h-brain', newer)))).toEqual({
        do: 'adopt',
        event: newer,
        at: 400,
      })
      const older = pref('p4', 250, 'starts 09:00')
      expect(planReconcile(base, mine, page(side('h-brain', older)))).toEqual({ do: 'push' })
    })

    it('both changed at the same moment: this device wins the tie', () => {
      const mine = side('h-mine', pref('p2', 300, 'starts 06:30'))
      const same = pref('p3', 300, 'starts 09:00')
      expect(planReconcile(base, mine, page(side('h-brain', same)))).toEqual({ do: 'push' })
    })

    it('a hand edit made before this device last changed the rule loses to that change', () => {
      const mine = side('h-mine', pref('p2', T('2026-06-10T13:00:00.000Z'), 'starts 06:30'))
      const edited = pref('p0', 100, 'starts 08:00')
      expect(
        planReconcile(base, mine, page(side('h-brain', edited), '2026-06-10T12:00:00.000Z'))
      ).toEqual({ do: 'push' })
    })

    it('the same on both sides is settled', () => {
      expect(planReconcile(undefined, here, page(side('h-here', P0)))).toEqual({ do: 'settle' })
    })

    it('a device joining a brain (no base): the newer side wins', () => {
      expect(planReconcile(undefined, here, page(side('h-brain', pref('p9', 50, 'x'))))).toEqual({
        do: 'push',
      })
      const newer = pref('p9', 150, 'x')
      expect(planReconcile(undefined, here, page(side('h-brain', newer)))).toEqual({
        do: 'adopt',
        event: newer,
        at: 150,
      })
      /* a rule this device never held is simply taken */
      expect(planReconcile(undefined, null, page(side('h-brain', newer)))).toEqual({
        do: 'adopt',
        event: newer,
        at: 150,
      })
    })

    it('a hand edit of a page taken before keeps one date in its id, the newest', () => {
      const once = pref(`p0~${(100).toString(36)}`, 100, 'starts 08:00')
      const at = T('2026-06-10T12:00:00.000Z')
      expect(planReconcile(base, here, page(side('h-brain', once)))).toMatchObject({
        do: 'adopt',
        event: { id: `p0~${at.toString(36)}`, ts: at },
      })
      expect(datedId(`p0~${at.toString(36)}`, at + 1)).toBe(`p0~${(at + 1).toString(36)}`)
      /* never the id it came from */
      expect(datedId(`p0~${at.toString(36)}`, at)).toBe(`p0~${at.toString(36)}~${at.toString(36)}`)
    })

    it('an adoption never overwrites the row this device holds', () => {
      const sameId = pref('p0', 200, 'starts 08:00')
      expect(planReconcile(base, here, page(side('h-brain', sameId)))).toEqual({
        do: 'adopt',
        event: { ...sameId, id: `p0~${(200).toString(36)}` },
        at: 200,
      })
    })
  })

  describe('a learned rule', () => {
    const L0 = learned('l0', 100)
    const mine = side('h-here', L0)

    it('brain → here: a rule picked up elsewhere is taken', () => {
      const L1 = learned('l1', 200)
      expect(planReconcile(undefined, null, page(side('h-brain', L1)))).toEqual({
        do: 'adopt',
        event: L1,
        at: 200,
      })
    })

    it('brain → here: a dismissal made elsewhere is taken', () => {
      const D = learned('d1', 300, 'dismissed_rule')
      expect(planReconcile(base, mine, page(side('h-brain', D, 'dismissed')))).toEqual({
        do: 'adopt',
        event: D,
        at: 300,
      })
    })

    it('brain → here: a retire with no row is taken at its time', () => {
      expect(planReconcile(base, mine, page(side('h-brain', null, 'retired', 300)))).toEqual({
        do: 'adopt',
        event: null,
        at: 300,
      })
    })

    it('here → brain: a forget made here goes', () => {
      const forgot = side('h-forgot', learned('d2', 300, 'dismissed_rule'), 'dismissed')
      expect(planReconcile(base, forgot, page(side('h-here', L0)))).toEqual({ do: 'push' })
    })
  })

  describe('a page deleted in gbrain', () => {
    const del = { deletedAt: '2026-06-10T12:00:00.000Z' }

    it('is a forget here, dated by the delete', () => {
      expect(planReconcile(base, here, del)).toEqual({ do: 'forget', at: T(del.deletedAt) })
    })

    it('an edit made here after the delete is the newer edit, and goes', () => {
      const later = side('h-mine', pref('p2', T('2026-06-10T13:00:00.000Z'), 'starts 06:30'))
      expect(planReconcile(base, later, del)).toEqual({ do: 'push' })
    })

    it('a rule already let go here only notes the delete', () => {
      const forgot = side('h-forgot', pref('f2', 300, '', 'forgotten_pref'), 'retired')
      expect(planReconcile(base, forgot, del)).toEqual({ do: 'deleted' })
    })

    it('a delete already taken changes nothing', () => {
      expect(planReconcile({ ...base, deleted: del.deletedAt }, here, del)).toEqual({
        do: 'nothing',
      })
    })

    describe('a page this device never landed (JOIN: weighed by date)', () => {
      it('the delete newer than the change here is a forget, dated by the delete', () => {
        expect(planReconcile(undefined, here, del)).toEqual({ do: 'forget', at: T(del.deletedAt) })
      })

      it('the change here newer brings the page back; a tie goes to this device', () => {
        const later = side('h-mine', pref('p2', T('2026-06-10T13:00:00.000Z'), 'starts 06:30'))
        expect(planReconcile(undefined, later, del)).toEqual({ do: 'restore' })
        const same = side('h-mine', pref('p3', T(del.deletedAt), 'starts 06:30'))
        expect(planReconcile(undefined, same, del)).toEqual({ do: 'restore' })
      })

      it('a rule let go here too only notes the delete, whenever it went', () => {
        for (const ts of [300, T('2026-06-10T13:00:00.000Z')]) {
          const forgot = side('h-forgot', pref('f2', ts, '', 'forgotten_pref'), 'retired')
          expect(planReconcile(undefined, forgot, del)).toEqual({ do: 'deleted' })
        }
      })

      it('a rule this device does not hold changes nothing', () => {
        expect(planReconcile(undefined, null, del)).toEqual({ do: 'nothing' })
      })
    })
  })

  it('a page that does not read is held, whatever else changed', () => {
    expect(planReconcile(base, here, { unreadable: true })).toEqual({ do: 'hold' })
    expect(planReconcile(undefined, null, { unreadable: true })).toEqual({ do: 'hold' })
  })
})

describe('what the move does, page by page (MEMORY S6)', () => {
  const pref = (id: string, ts: number, value: string, kind: MemoryEvent['kind'] = 'preference') =>
    row(id, kind, { ts, pref: { ...gym, value } })
  const side = (
    hash: string,
    event: MemoryEvent | null,
    status: StateSide['status'] = 'active',
    ts = event?.ts ?? 0
  ): StateSide => ({ hash, ts, status, event })
  const here = side('h-here', pref('p0', 100, 'starts 07:00'))

  it("an older MEW's page holding the rule this device holds is rewritten in place", () => {
    /* written after the rule was told, as every mirror write was */
    const older = pref('brain-p', 150, 'starts 07:00')
    expect(planMigrate(here, { older, at: 150 })).toEqual({ do: 'push' })
  })

  it("an older MEW's page with another value: the newer wins, and a tie stays here", () => {
    const told = pref('brain-p', 200, 'starts 08:00')
    expect(planMigrate(here, { older: told, at: 200 })).toEqual({
      do: 'adopt',
      event: told,
      at: 200,
    })
    expect(planMigrate(here, { older: { ...told, ts: 100 }, at: 100 })).toEqual({ do: 'push' })
    expect(planMigrate(here, { older: { ...told, ts: 50 }, at: 50 })).toEqual({ do: 'push' })
  })

  it('a forget made here after the page was written still wins', () => {
    const forgot = side('h-gone', pref('f0', 300, '', 'forgotten_pref'), 'retired')
    expect(planMigrate(forgot, { older: pref('brain-p', 150, 'starts 07:00'), at: 150 })).toEqual({
      do: 'push',
    })
    /* told in the brain after that forget: the brain's is the newer */
    const later = pref('brain-p', 400, 'starts 07:00')
    expect(planMigrate(forgot, { older: later, at: 400 })).toEqual({
      do: 'adopt',
      event: later,
      at: 400,
    })
  })

  it('a rule only the brain holds is taken', () => {
    const only = pref('brain-p', 150, 'starts 09:00')
    expect(planMigrate(null, { older: only, at: 150 })).toEqual({
      do: 'adopt',
      event: only,
      at: 150,
    })
  })

  it('a "let go" page: newer than the rule here it lets go of it, older it is rewritten', () => {
    expect(planMigrate(here, { older: null, at: 200 })).toEqual({
      do: 'adopt',
      event: null,
      at: 200,
    })
    expect(planMigrate(here, { older: null, at: 50 })).toEqual({ do: 'push' })
    const forgot = side('h-gone', pref('f0', 300, '', 'forgotten_pref'), 'retired')
    expect(planMigrate(forgot, { older: null, at: 50 })).toEqual({ do: 'push' })
    /* a rule this device never held: nothing to take */
    expect(planMigrate(null, { older: null, at: 50 })).toEqual({ do: 'nothing' })
  })

  it("a page in this build's format is a reconcile with no base", () => {
    const moved = side('h-here', pref('p0', 100, 'starts 07:00'))
    expect(planMigrate(here, { page: moved, updatedAt: '2026-06-10T12:00:00.000Z' })).toEqual({
      do: 'settle',
    })
    const newer = side('h-brain', pref('p1', 200, 'starts 08:00'))
    expect(planMigrate(here, { page: newer, updatedAt: '2026-06-10T12:00:00.000Z' })).toEqual({
      do: 'adopt',
      event: newer.event,
      at: 200,
    })
  })

  it('a page that does not read is held', () => {
    expect(planMigrate(here, { unreadable: true })).toEqual({ do: 'hold' })
  })
})

describe('a page an older MEW wrote over a record, once MEW has moved in (task 72)', () => {
  /* an older MEW (rc1, or this build before the fix, with the switch off)
     writes a rule's page in its own format: the payload with no envelope.
     The reconcile reads it as the move does, an older copy of the rule dated
     when the brain stored it, and never holds it */
  const pref = (id: string, ts: number, value: string, kind: MemoryEvent['kind'] = 'preference') =>
    row(id, kind, { ts, pref: { ...gym, value } })
  const side = (
    hash: string,
    event: MemoryEvent | null,
    status: StateSide['status'] = 'active',
    ts = event?.ts ?? 0
  ): StateSide => ({ hash, ts, status, event })
  const here = side('h-here', pref('p0', 100, 'starts 07:00'))
  /* what this device landed on the page: the same rule */
  const landed = { hash: 'h-here', ts: 100 }

  it('holding the rule this device holds, it is rewritten in this format', () => {
    const older = pref('brain-p', 150, 'starts 07:00')
    expect(planReconcile(landed, here, { older, at: 150 })).toEqual({ do: 'push' })
    expect(planReconcile(undefined, here, { older, at: 150 })).toEqual({ do: 'push' })
  })

  it('written over what this device landed, with nothing changed here since: it is the newer, whatever the clocks say', () => {
    /* CAUSE BEFORE CLOCK: the page held this device's copy, so the older
       MEW wrote after it; a clock behind this one dates the change after
       the row it replaces */
    const behind = pref('brain-p', 60, 'starts 08:00')
    expect(planReconcile(landed, here, { older: behind, at: 60 })).toEqual({
      do: 'adopt',
      event: { ...behind, id: datedId(behind.id, 101), ts: 101 },
      at: 101,
    })
    const ahead = pref('brain-p', 150, 'starts 08:00')
    expect(planReconcile(landed, here, { older: ahead, at: 150 })).toEqual({
      do: 'adopt',
      event: ahead,
      at: 150,
    })
  })

  it('with a change made here since, the newer wins and a tie stays here', () => {
    const changed = side('h-changed', pref('p1', 200, 'starts 09:00'))
    const told = pref('brain-p', 300, 'starts 08:00')
    expect(planReconcile(landed, changed, { older: told, at: 300 })).toEqual({
      do: 'adopt',
      event: told,
      at: 300,
    })
    expect(planReconcile(landed, changed, { older: { ...told, ts: 200 }, at: 200 })).toEqual({
      do: 'push',
    })
    expect(planReconcile(landed, changed, { older: { ...told, ts: 150 }, at: 150 })).toEqual({
      do: 'push',
    })
  })

  it('on a page this device never landed (a join), the newer wins and a tie stays here', () => {
    const told = pref('brain-p', 150, 'starts 08:00')
    expect(planReconcile(undefined, here, { older: told, at: 150 })).toEqual({
      do: 'adopt',
      event: told,
      at: 150,
    })
    expect(planReconcile(undefined, here, { older: { ...told, ts: 100 }, at: 100 })).toEqual({
      do: 'push',
    })
    expect(planReconcile(undefined, null, { older: told, at: 150 })).toEqual({
      do: 'adopt',
      event: told,
      at: 150,
    })
  })

  it('a "let go" page lets the rule go here unless this device changed it since, and later', () => {
    expect(planReconcile(landed, here, { older: null, at: 60 })).toEqual({
      do: 'adopt',
      event: null,
      at: 101,
    })
    const changed = side('h-changed', pref('p1', 200, 'starts 09:00'))
    expect(planReconcile(landed, changed, { older: null, at: 150 })).toEqual({ do: 'push' })
    expect(planReconcile(landed, changed, { older: null, at: 250 })).toEqual({
      do: 'adopt',
      event: null,
      at: 250,
    })
    /* let go here too: the page is rewritten as this format's let-go record */
    const forgot = side('h-gone', pref('f0', 300, '', 'forgotten_pref'), 'retired')
    expect(planReconcile(landed, forgot, { older: null, at: 400 })).toEqual({ do: 'push' })
    /* a rule this device never held: nothing to take */
    expect(planReconcile(undefined, null, { older: null, at: 50 })).toEqual({ do: 'nothing' })
  })

  it('is never held', () => {
    for (const older of [pref('brain-p', 150, 'starts 08:00'), null])
      for (const local of [here, null])
        for (const base of [landed, undefined])
          expect(planReconcile(base, local, { older, at: 150 }).do).not.toBe('hold')
  })
})
