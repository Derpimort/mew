/* A nudge card reads in lower case, the terminal look. What names something
   exactly keeps its case (task 79 round 2, R3): a path, since on a
   case-sensitive disk documents/mew is not the folder Documents/MEW, and the
   product's name. */

/* a path: a word, then one or more /segments; or MEW as a word of its own */
const EXACT = /([A-Za-z][\w.-]*(?:\/[\w.-]+)+|\bMEW\b)/

/** The card's lower case, with each path and the product's name as written. */
export function cardCase(text: string): string {
  return text
    .split(EXACT)
    .map((part, i) => (i % 2 ? part : part.toLowerCase()))
    .join('')
}
