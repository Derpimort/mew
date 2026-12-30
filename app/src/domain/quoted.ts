/* Text someone other than the owner wrote, as the model reads it (SEC 3, task 115;
   SEC 5, task 120, labels calendar and brain text the same way): its source in
   brackets, then the text as one quoted line. JSON quoting keeps a newline or a quote
   mark inside the text, so the text cannot end its quote, and angle brackets become
   their look-alikes, so it cannot open or close a tag of the prompt. JSON leaves the
   line and paragraph separators (U+2028, U+2029) and the next-line mark (U+0085) as
   they are, and some readers break a line at them, so they are written as \u escapes
   too: the quote stays one line for every reader. */
export function quoted(source: string, text: string): string {
  return `[${source}] ${JSON.stringify(lookAlike(text)).replace(SEPARATORS, escaped)}`
}

/** Angle brackets as their look-alikes, so the text cannot open or close a tag. */
export const lookAlike = (text: string): string => text.replace(/</g, '‹').replace(/>/g, '›')

const SEPARATORS = /[\u0085\u2028\u2029]/g
const escaped = (c: string) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`

/** What inert() writes as an escape: every C0 control but tab (VT and FF break a
    line too, review Y1; JSON escapes them all), and the separators quoted() escapes. */
const breaks = (c: string): boolean => {
  const n = c.charCodeAt(0)
  return (n < 0x20 && n !== 0x09) || n === 0x85 || n === 0x2028 || n === 0x2029
}

/** SEC 5b (task 163): words in a line the model reads that are not quoted (a standing
    rule's name and words), kept to that line: angle brackets as look-alikes, and each
    line break as an escape (a newline and a return as JSON writes them). */
export function inert(text: string): string {
  return Array.from(lookAlike(text), (c) =>
    c === '\n' ? '\\n' : c === '\r' ? '\\r' : breaks(c) ? escaped(c) : c
  ).join('')
}
