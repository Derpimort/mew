/* Text someone other than the owner wrote, as the model reads it (SEC 3, task 115;
   SEC 5, task 120, labels calendar and brain text the same way): its source in
   brackets, then the text as one quoted line. JSON quoting keeps a newline or a quote
   mark inside the text, so the text cannot end its quote, and angle brackets become
   their look-alikes, so it cannot open or close a tag of the prompt. JSON leaves the
   line and paragraph separators (U+2028, U+2029) and the next-line mark (U+0085) as
   they are, and some readers break a line at them, so they are written as \u escapes
   too: the quote stays one line for every reader. */
export function quoted(source: string, text: string): string {
  const json = JSON.stringify(text.replace(/</g, '‹').replace(/>/g, '›'))
  return `[${source}] ${json.replace(/[\u0085\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}`
}
