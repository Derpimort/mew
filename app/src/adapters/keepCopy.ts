import { isTauri, saveBackupCopy, type SavedCopy } from './desktop'
import { backupDownloadName, downloadJson } from './download'

/* Task 307: "download a copy" (the chat line's chip) and Settings' "download"
   keep a copy of the week outside MEW's own storage. A browser saves the file
   and shows its own download. On the desktop the shell writes the file itself
   (save_backup_copy), so MEW knows where it landed, or why it did not, and says
   so where the owner tapped. Either way the file is the json the caller hands
   in: the export the download always used, which carries no key. */

/** What became of a copy the owner asked for. */
/* red: 'handed' is named for the rows; nothing returns it yet */
export type KeptCopy =
  | { kind: 'downloaded' }
  | ({ kind: 'saved' } & SavedCopy)
  | { kind: 'handed'; file: string }
  | { kind: 'refused'; reason: string }

/** The words of a refusal: the shell's reason, or an error's message. */
export const reasonOf = (err: unknown): string =>
  err instanceof Error ? err.message : typeof err === 'string' ? err : String(err)

/** Keep `json` as `name`: the browser's download on the web, the shell's
    write on the desktop. */
export async function keepCopy(json: string, name: string): Promise<KeptCopy> {
  if (!isTauri()) {
    downloadJson(json, name)
    return { kind: 'downloaded' }
  }
  try {
    return { kind: 'saved', ...(await saveBackupCopy(name, json)) }
  } catch (err) {
    return { kind: 'refused', reason: reasonOf(err) }
  }
}

/** Settings' "download": the export, named for the owner's day. An export
    that reads nothing is a refusal too, said with its reason. */
export async function keepBackupCopy(
  exportJson: () => Promise<string>,
  now: Date
): Promise<KeptCopy> {
  let json: string
  try {
    json = await exportJson()
  } catch (err) {
    return { kind: 'refused', reason: reasonOf(err) }
  }
  return keepCopy(json, backupDownloadName(now))
}
