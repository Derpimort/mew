/* Task 144: the keyless floor's line reads ride their own chunk, with one
   loader (lazy-load rule 1): a failed load is forgotten, and the next line
   asks again, under a fresh URL where the browser named one. Hydrate starts
   it (rule 2), so the first line typed after a start finds it in and its reply
   lands with the line. While it stays out, a line it would read gets the
   reload line and its chip, and every other line reads as before (rule 7). */

import { firstUse } from '../../state/firstUse'

export const lineReads = firstUse(() => import('./lineReads'), 'readLine')

/** A line the chunk would read: a joiner, a choice, a condition, a length
    like 1h30, a date like "on the 3rd", or, after a resize verb, a pair
    "from … to …" or a bare hour it reads as a clock ("to 14h") */
export const READS_LINE =
  /\s(?:and|then|or|if)\s|;|\d+h\d\d|\d:\d\d\s*h(?:ours?|rs?)?\b|\bthe \d|^\s*(?:make|set|change|shorten|extend|resize|update)\b.*\b(?:from\s+\d{1,2}(?:h|:\d\d)|to\s+(?:1[3-9]|2[0-3])h\b)/i
