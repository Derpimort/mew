/* #291 J7: the backup side MEW needs only now and then, in a chunk of its
   own, off main. hydrate starts it once the week is on screen, and whatever
   needs it waits on that one load (store.ts, loadBackupCare). It holds what
   MEW says about this device's copy and its backups (backupLines), Settings'
   restore picker, and the dated copy a held backup writes.

   What stays in main, beside the write keeper: the keeper's lines and the
   open-failed line (heldLines), "download a copy" (the web's one way out
   while writes are refused, which a reload would drop), and the put-back of
   a cleared copy (its writes never wait on a chunk; only its line does). */

import { backupPath, writeBackup } from '../adapters/desktop'
import { logger } from '../adapters/logger'
import { backupLines } from './backupLines'

export { backupLines }

const log = logger.withContext('store')

/** Settings' restore picker (DATA-SAFETY m2): the line for a file that does
    not come back, said where the tap was, or null once it is restored. A
    restore is one transaction, so the week stays whole. `restore` is the
    store's restore of a backup; `openFailed` says a restore landed and its
    read-back failed, when the screen's own line speaks instead. */
export async function pickedFile(
  text: string | null,
  restore: (json: string) => Promise<unknown>,
  openFailed: () => boolean
): Promise<string | null> {
  if (text === null) return backupLines.restoreUnopened
  try {
    JSON.parse(text)
  } catch {
    return backupLines.restoreUnread
  }
  try {
    /* JSON that holds no MEW backup changes nothing (restore safety M4) */
    return (await restore(text)) === 'not-a-backup' ? backupLines.restoreUnread : null
  } catch (err) {
    if (openFailed()) return null
    log.warn('restore/file', { note: 'the week stays as it is' }, err)
    return backupLines.restoreFailed
  }
}

/** DS-1 ruling 7: while mew-backup.json waits to be kept, today's dated copy
    keeps the week on disk. The one this profile wrote at an earlier start
    today (`own`, kept with the hold) is its own, so a restart rewrites it
    (round 2, R2). The shell answers with the name it wrote: gives that
    name and its display path, or null. */
export async function datedCopy(
  json: () => Promise<string>,
  own: string | undefined
): Promise<{ path: string; file: string } | null> {
  const file = await writeBackup(await json(), { datedOnly: true, own })
  return typeof file === 'string' ? { path: backupPath(file), file } : null
}
