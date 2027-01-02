import type { SavedCopy } from './desktop'
import { backupDownloadName, downloadJson } from './download'

/* Task 307, RED: today's behaviour stands in. Every copy is handed to the
   webview's download, the desktop's too. */

export type KeptCopy =
  { kind: 'downloaded' } | ({ kind: 'saved' } & SavedCopy) | { kind: 'refused'; reason: string }

export const reasonOf = (err: unknown): string =>
  err instanceof Error ? err.message : typeof err === 'string' ? err : String(err)

export async function keepCopy(json: string, name: string): Promise<KeptCopy> {
  downloadJson(json, name)
  return { kind: 'downloaded' }
}

export async function keepBackupCopy(
  exportJson: () => Promise<string>,
  now: Date
): Promise<KeptCopy> {
  let json: string
  try {
    json = await exportJson()
  } catch {
    return { kind: 'downloaded' } // today Settings says nothing at all
  }
  return keepCopy(json, backupDownloadName(now))
}
