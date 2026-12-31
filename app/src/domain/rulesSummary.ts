/* Task 107: "what are my rules" answered from the standing rulebook.
   RED stub: the rows name the lines. */

import type { PrefPayload } from './types'

/** The rules as lines, grouped by kind; `learned`: the rules MEW learned
    and the owner confirmed, as the memory console names them. */
export function rulesLines(
  _prefs: readonly PrefPayload[],
  _learned: readonly { title: string; label: string }[] = []
): string[] {
  return []
}
