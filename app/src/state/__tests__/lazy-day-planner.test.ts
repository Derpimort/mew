/* PLANNER slice 6, the bundle budget: the day planner (domain/dayProposal.ts)
   runs once a morning and on propose_day, so it loads in its own chunk, the
   way the chip reply reader does. Hydrate starts the load; the morning pass
   waits for it and burns its once-a-day key only once it has run, so a boot
   after the brief still gets the day's one proposal. Its own file, so the
   store module here has never loaded the planner. Fixtures use the neutral
   scenario. */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { dayKey } from '../../domain/time'
import { useMew } from '../store'

const pristine = useMew.getState()
const AT = new Date(2026, 5, 9, 8, 40) // Tuesday, June 9, after the 08:30 brief
const TODAY = '2026-06-09'

describe('PLANNER slice 6 — the day planner loads after first paint', () => {
  it('the morning pass waits for the planner, then posts the one proposal and burns the key', async () => {
    vi.setSystemTime(AT)
    fakeDb.reset()
    fakeDb.settings = { ...pristine.settings }
    /* a hydrated session whose planner chunk has yet to arrive (hydrate would
       start the load; this file never ran it, so the tick below is the first
       to ask) */
    useMew.setState(
      {
        ...pristine,
        hydrated: true,
        lastTickDay: dayKey(AT),
        nowMs: AT.getTime(),
        lastActivityMs: AT.getTime(),
      },
      true
    )
    const proposals = () =>
      useMew.getState().chat.filter((m) => m.choices?.some((c) => c.id === 'day-use'))

    useMew.getState().tick()
    /* the brief is out; the planner is still loading, so the key waits too */
    expect(useMew.getState().chat.some((m) => m.nudgeType === 'morning-brief')).toBe(true)
    expect(proposals()).toHaveLength(0)
    expect(useMew.getState().engine.lastFired['day-proposal']).toBeUndefined()

    await vi.dynamicImportSettled()
    expect(proposals()).toHaveLength(1)
    expect(proposals()[0].body).toMatch(/^Today fits with .*\. A shape for today: lunch /)
    expect(useMew.getState().engine.lastFired['day-proposal']?.key).toBe(TODAY)

    /* and once a day still holds: the next tick adds none */
    useMew.getState().tick()
    await vi.dynamicImportSettled()
    expect(proposals()).toHaveLength(1)
  })

  it('no source file binds a value from the planner: the store reaches it through import() alone', () => {
    const SRC = path.resolve(__dirname, '../..')
    const PLANNER = path.join(SRC, 'domain/dayProposal')
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name)
        if (statSync(full).isDirectory()) return name === '__tests__' ? [] : files(full)
        return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) ? [full] : []
      })
    const eager: string[] = []
    for (const file of files(SRC)) {
      const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
      for (const st of sf.statements) {
        if (!ts.isImportDeclaration(st) && !ts.isExportDeclaration(st)) continue
        const spec = st.moduleSpecifier
        if (!spec || !ts.isStringLiteral(spec) || !spec.text.startsWith('.')) continue
        if (path.resolve(path.dirname(file), spec.text).replace(/\.tsx?$/, '') !== PLANNER) continue
        const typeOnly = ts.isImportDeclaration(st)
          ? st.importClause?.isTypeOnly === true
          : st.isTypeOnly
        if (!typeOnly) eager.push(`${path.relative(SRC, file)}: ${st.getText(sf)}`)
      }
    }
    expect(eager).toEqual([])
  })
})
