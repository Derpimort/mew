/* Text someone other than the owner wrote, as the model reads it (SEC 3, task 115;
   SEC 5, task 120, labels calendar and brain text the same way): its source in
   brackets, then the text as one quoted line. JSON quoting keeps a newline or a quote
   mark inside the text, so the text cannot end its quote, and angle brackets become
   their look-alikes, so it cannot open or close a tag of the prompt. */
export function quoted(source: string, text: string): string {
  return `[${source}] ${JSON.stringify(text.replace(/</g, '‹').replace(/>/g, '›'))}`
}
