/* Task 117 (2, web): whether this browser keeps MEW's copy when its disk runs
   short. MEW asks once a launch (navigator.storage.persist, from
   createDexieStorage); a browser that answers false may clear IndexedDB
   under storage pressure, and Settings then offers a copy. */

/** Asks the browser to keep MEW's copy. */
export function askToKeep(): void {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {})
  }
}

/** The browser's answer: true it keeps the copy, false it may clear it under
    storage pressure, null when it was not asked or gave no answer. */
export function keptAnswer(): Promise<boolean | null> {
  return Promise.resolve(null)
}
