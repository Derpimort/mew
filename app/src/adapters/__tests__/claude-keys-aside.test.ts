/* Task 195, the manager's ruling on review round 2: the owner's tap that runs Claude Code
   here on the plan, with the ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN in MEW's
   environment set aside, is this device's own switch. It joins task 184's device-own
   list: a restore keeps it, and a backup carries none, so a backup restored on another
   machine never starts that machine's Claude Code on a choice it did not make there. */
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../domain/types'
import { createDexieStorage } from '../storage'
import { restoredSettings, stripSecrets, type StoragePort } from '../storage-port'

let store: StoragePort

const here = (over: Partial<Settings> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  modelAccess: 'plan',
  ...over,
})

const backupOf = (settings: Partial<Settings>) =>
  JSON.stringify({
    blocks: [],
    captures: [],
    chat: [],
    memory: [],
    settings: { ...DEFAULT_SETTINGS, ...settings },
  })

beforeEach(async () => {
  store = createDexieStorage()
  await store.wipe()
})

describe("task 195: the plan-here switch is this device's own", () => {
  it('a restore keeps the switch this device has, whatever the backup holds', () => {
    const chose = restoredSettings(here(), here({ claudeKeysAside: true })).settings
    expect(chose.claudeKeysAside).toBe(true)
    /* a backup from a build before the switch left exports, which carried it */
    const fromElsewhere = restoredSettings(here({ claudeKeysAside: true }), here()).settings
    expect(fromElsewhere.claudeKeysAside).toBeUndefined()
  })

  it('a put-back keeps it as this device has it', () => {
    const back = restoredSettings(here(), here({ claudeKeysAside: true }), { putBack: true })
    expect(back.settings.claudeKeysAside).toBe(true)
  })

  it('every export path leaves it out: the shared redaction, and the real export', async () => {
    expect(stripSecrets(here({ claudeKeysAside: true }))).not.toHaveProperty('claudeKeysAside')
    await store.putSettings(here({ claudeKeysAside: true }))
    const exported = JSON.parse(await store.exportJson()) as { settings: Settings }
    expect(exported.settings).not.toHaveProperty('claudeKeysAside')
    expect(exported.settings.modelAccess).toBe('plan')
  })

  it('a restore through the real vehicle keeps it on this device', async () => {
    await store.putSettings(here({ claudeKeysAside: true }))
    await store.importJson(backupOf({ modelAccess: 'key' }))
    const got = (await store.load()).settings!
    expect(got.claudeKeysAside).toBe(true)
  })
})
