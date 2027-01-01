/* Task 184: a restore keeps this device's own switches. The upgrade-path
   sweep restored a 2026.9 / 2026.12 backup on a device set to plan sign-in,
   opus, web research off and the tool server off: it came out on a key,
   sonnet, web research on and the tool server on, with nothing said. How
   this device reaches its models and its tool server are its own; web
   research is the profile's choice when the backup carries it. Keys that
   describe the backup's own tables (its series marks) ride with them
   (board 6370). The real store over the real Dexie on fake-indexeddb.
   Fixtures are neutral. */

import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Block, type Settings } from '../../domain/types'
import { addDaysKey, dayKey } from '../../domain/time'
import { fillSeries } from '../../domain/seriesFill'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fencePerTest,
  fenceStorage,
  notifyMock,
  suiteClockPerTest,
} from './storeHarness'

vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* this device: on its plan, a plan model of its own, web research and the
   tool server off */
const SWITCHES = {
  modelAccess: 'plan',
  claudePlanModel: 'opus',
  chatgptPlanModel: 'gpt-5.4-mini',
  webResearch: 'off',
  mcpServer: false,
} as const
const HERE: Settings = { ...DEFAULT_SETTINGS, ...SWITCHES, mewName: 'Pixie' }

/** a backup made by a MEW from before these settings existed */
function oldBackup(over: { blocks?: Block[]; settings?: Partial<Settings> } = {}) {
  const settings: Partial<Settings> = { ...DEFAULT_SETTINGS, mewName: 'Mochi', ...over.settings }
  for (const k of Object.keys(SWITCHES)) delete settings[k as keyof Settings]
  return JSON.stringify({
    blocks: over.blocks ?? [],
    captures: [],
    chat: [],
    memory: [],
    settings,
  })
}

async function device(settings: Settings, blocks: Block[] = []) {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  await db.kv.put({ key: 'settings', value: settings })
  if (blocks.length) await db.blocks.bulkPut(blocks)
  db.close()
}

async function start() {
  vi.resetModules()
  fenceStorage()
  const { useMew } = await import('../store')
  const { writesSettled } = await import('../pendingWrites')
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  await useMew.getState().hydrate()
  return { useMew, writesSettled }
}

fencePerTest()
suiteClockPerTest()
beforeEach(async () => {
  await new Promise<void>((done) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onsuccess = req.onerror = req.onblocked = () => done()
  })
})
afterEach(() => {
  vi.useRealTimers()
})

describe("task 184: a restore keeps this device's own switches", { timeout: 20_000 }, () => {
  it("the restore's line says which of this device's settings stayed", async () => {
    await device(HERE)
    const { useMew, writesSettled } = await start()
    expect(await useMew.getState().importData(oldBackup())).toBe('restored')
    await writesSettled()
    const s = useMew.getState().settings
    expect(s).toMatchObject({ ...SWITCHES, mewName: 'Mochi' })
    const line = useMew
      .getState()
      .chat.filter((m) => m.body.startsWith('Restored'))
      .at(-1)!
    expect(line.body).toContain(
      'This device keeps its own model access, web research setting and tool server.'
    )
  })

  it('a backup with the same switches as this device says nothing of them', async () => {
    await device(HERE)
    const { useMew, writesSettled } = await start()
    const same = JSON.stringify({
      ...JSON.parse(oldBackup()),
      settings: { ...DEFAULT_SETTINGS, ...SWITCHES, mewName: 'Mochi' },
    })
    expect(await useMew.getState().importData(same)).toBe('restored')
    await writesSettled()
    const line = useMew
      .getState()
      .chat.filter((m) => m.body.startsWith('Restored'))
      .at(-1)!
    expect(line.body).not.toContain('This device keeps its own')
  })

  it('an older backup restored on a device holding a series mark fills the series to the horizon with no gap', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const S = 'series-standup'
    const today = dayKey(new Date())
    const from = addDaysKey(today, -42)
    const first: Block = {
      id: `${S}-${from}`,
      title: 'Standup',
      tag: 'work',
      dayKey: from,
      startMin: 8 * 60,
      endMin: 8 * 60 + 30,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
      recurringBlockId: S,
      rrule: { freq: 'DAILY', interval: 1 },
    }
    /* the backup was taken six weeks ago, its series filled 52 weeks ahead
       of then, by a MEW whose backup holds no mark; this device has filled
       on to today's 52 weeks. The fill is made from a mark on its first day:
       with none, the one block would read as an older MEW's series already
       filled from that day, and nothing would be made (task 186) */
    const then = fillSeries([first], { [S]: { from, through: from } }, from)
    const here = fillSeries(then.blocks, then.fill, today)
    await device({ ...HERE, seriesFill: here.fill }, here.blocks)
    const { useMew, writesSettled } = await start()
    expect(await useMew.getState().importData(oldBackup({ blocks: then.blocks }))).toBe('restored')
    await writesSettled()
    const days = (blocks: Block[]) =>
      blocks
        .filter((b) => b.recurringBlockId === S)
        .map((b) => b.dayKey)
        .sort()
    const want = fillSeries(then.blocks, undefined, today)
    expect(days(useMew.getState().blocks)).toEqual(days(want.blocks))
    expect(days(useMew.getState().blocks).at(-1), 'up to the horizon').toBe(
      days(here.blocks).at(-1)
    )
  })
})
