/* MEMORY rehearsal (task 53), live: the engine (brainRehearsal.ts) against a
   throwaway gbrain at the pin, through the shipping HTTP port.

   scripts/rehearse-brain-move.mjs starts that brain, copies the backup, and
   runs this file with MEW_REHEARSAL_BACKUP (the copy), MEW_REHEARSAL_OUT
   (where the counts go), MEW_BRAIN_URL and MEW_BRAIN_TOKEN. Without them it
   skips, so CI never runs it. Run it through the script: the script removes
   the brain and the copy afterwards, and shows only what passes its
   vocabulary. */

import 'fake-indexeddb/auto'
import { readFileSync, writeFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { aiAdapterMock, desktopMock, notifyMock } from './storeHarness'
import { desktopFakes, launchPort, newWorld, rehearse } from './brainRehearsal'

const BACKUP = process.env.MEW_REHEARSAL_BACKUP ?? ''
const OUT = process.env.MEW_REHEARSAL_OUT ?? ''

const h = vi.hoisted(() => ({ world: null as ReturnType<typeof newWorld> | null }))
function world() {
  return (h.world ??= newWorld(process.env.MEW_BRAIN_URL ?? '', process.env.MEW_BRAIN_TOKEN ?? ''))
}

/* the real module under the fakes, so a shell call this file does not name
   is the browser no-op it is off the desktop */
vi.mock('../../adapters/desktop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../adapters/desktop')>()),
  ...desktopMock(),
  ...desktopFakes(world),
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
vi.mock('../../adapters/brain/gbrainHttp', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../adapters/brain/gbrainHttp')>()
  return {
    ...real,
    /* the shipping port, aimed at the throwaway brain whatever the settings
       say, and counted; each launch's store makes one */
    createGbrainHttp: (cfg: Parameters<typeof real.createGbrainHttp>[0]) =>
      launchPort(
        world(),
        (enabled) =>
          real.createGbrainHttp({ url: () => world().url, token: () => world().token, enabled }),
        cfg.enabled
      ),
  }
})

describe.skipIf(!BACKUP || !OUT || !process.env.MEW_BRAIN_URL)(
  'the move, rehearsed on a copy of a backup (scripts/rehearse-brain-move.mjs)',
  () => {
    it(
      'runs every check and writes the counts',
      async () => {
        const { createGbrainHttp } = await vi.importActual<
          typeof import('../../adapters/brain/gbrainHttp')
        >('../../adapters/brain/gbrainHttp')
        const w = world()
        const reader = createGbrainHttp({
          url: () => w.url,
          token: () => w.token,
          enabled: () => true,
        })
        const report = await rehearse(readFileSync(BACKUP, 'utf8'), w, reader, {
          fault: process.env.MEW_REHEARSAL_FAULT ?? '',
        })
        writeFileSync(OUT, JSON.stringify(report, null, 2))
        expect(report.rehearsal).toBe(1)
      },
      40 * 60_000
    )
  }
)
