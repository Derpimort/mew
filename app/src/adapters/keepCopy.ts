import { NOT_LOADED } from '../state/firstUse'
import { isTauri, saveBackupCopy, type SavedCopy } from './desktop'
import { backupDownloadName, downloadJson } from './download'

/* Task 307: "download a copy" (the chat line's chip) and Settings' "download"
   keep a copy of the week outside MEW's own storage. A browser saves the file
   and shows its own download. On the desktop the shell writes the file itself
   (save_backup_copy), so MEW knows where it landed, or why it did not, and says
   so where the owner tapped. Either way the file is the json the caller hands
   in: the export the download always used, which carries no key. */

/** What became of a copy the owner asked for: downloaded (the web), saved
    by the shell (the desktop), handed to the webview's download (the desktop
    with its desktop side out, as before task 307), or refused. */
export type KeptCopy =
  | { kind: 'downloaded' }
  | ({ kind: 'saved' } & SavedCopy)
  | { kind: 'handed'; file: string }
  | { kind: 'refused'; reason: string }

/** The words of a refusal: the shell's reason, or an error's message. */
export const reasonOf = (err: unknown): string =>
  err instanceof Error ? err.message : typeof err === 'string' ? err : String(err)

/** Keep `json` as `name`: the browser's download on the web, the shell's
    write on the desktop. With MEW's desktop side out (one reload away), the
    shell is out of reach but the webview's own download still works, so the
    copy goes that way, as it did before the shell wrote it: a way to keep the
    week that holds when the desktop side is what is missing. */
export async function keepCopy(json: string, name: string): Promise<KeptCopy> {
  if (!isTauri()) {
    downloadJson(json, name)
    return { kind: 'downloaded' }
  }
  try {
    return { kind: 'saved', ...(await saveBackupCopy(name, json)) }
  } catch (err) {
    const reason = reasonOf(err)
    if (reason !== NOT_LOADED.desktop) return { kind: 'refused', reason }
    downloadJson(json, name)
    return { kind: 'handed', file: name }
  }
}

/* Settings' copy in flight: a tap while it is asked shares its answer */
let keeping: Promise<KeptCopy> | null = null

/** Settings' "download": the export, named for the owner's day. An export
    that reads nothing is a refusal too, said with its reason. A second tap
    while a copy is on its way gets that copy's answer, so one tap's worth of
    taps makes one file. */
export function keepBackupCopy(exportJson: () => Promise<string>, now: Date): Promise<KeptCopy> {
  keeping ??= (async (): Promise<KeptCopy> => {
    let json: string
    try {
      json = await exportJson()
    } catch (err) {
      return { kind: 'refused', reason: reasonOf(err) }
    }
    return keepCopy(json, backupDownloadName(now))
  })().finally(() => {
    keeping = null
  })
  return keeping
}
