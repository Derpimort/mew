import { dayKey } from '../domain/time'

/** Hand the browser a file to save: the way a plain browser keeps a copy
    outside its own storage (Settings' download, and the line MEW posts when
    this device's copy cannot be saved). */
export function downloadJson(json: string, name: string): void {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

/** A downloaded copy's name: the owner's own day, the way the desktop names
    its dated copies (a UTC date is another day each evening west of UTC and
    each morning east of it). */
export function backupDownloadName(now: Date): string {
  return `mew-backup-${dayKey(now)}.json`
}
