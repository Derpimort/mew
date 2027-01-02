/* Text on the clipboard, for "copy link" (task 312) and the sign-in link's
   chip (task 296). The text goes to the clipboard and nowhere else: no store,
   no log, no backup. */

/** Put the text on the clipboard. The write starts in the tap's own turn (a
    webview asks for a user gesture). False when the webview refuses it: the
    chip then shows the text in a field, to copy by hand. */
export async function copyText(text: string): Promise<boolean> {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  if (!clipboard?.writeText) return false
  try {
    await clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
