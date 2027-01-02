/* Key-shaped words and an address with credentials for the working line's rows
   (researchLine.ts keeps them off the screen). Each is put together from pieces
   here, so no key-shaped literal sits in the source for a scanner to stop on.
   None is a real key. */

const k = (...parts: string[]) => parts.join('')

/** one of each shape the line drops: provider prefixes and a long mixed run */
export const KEYS = [
  k('sk-ant', '-api03-', 'Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0Lz'),
  k('sk-', 'proj-', 'Ab12Cd34Ef56Gh78Ij90Kl12'),
  k('ghp', '_', 'Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78'),
  k('AI', 'za', 'SyAb12Cd34Ef56Gh78Ij90Kl12Mn34Op5'),
  k('Zx9Qw8Er7Ty6Ui5', 'Op4As3Df2Gh1Jk0LzXc'),
]
export const KEY = KEYS[0]
/** a piece of KEY that must never be on the line */
export const KEY_PIECE = 'Zx9Qw8'

/** an address with a user and a password in it */
export const CRED = k('https://owner', ':', 'hunter2', '@', 'calendar.example/feed')
/** the password in CRED, which must never be on the line */
export const CRED_PIECE = 'hunter2'

/** a brain token (gbrain_…, a prefix from the logger's own list) */
export const BRAIN_TOKEN = k('gbrain', '_', 'a1b2c3d4e5f6')
/** a piece of BRAIN_TOKEN that must never be on the line */
export const BRAIN_PIECE = 'a1b2c3'

/** keys glued to punctuation, as a query can carry them, each with what the
    line shows (null: nothing is left of the query) */
export const GLUED: [query: string, line: string | null][] = [
  [`why "${KEY}" fails`, 'why fails'],
  [`key=${KEY} error`, 'error'],
  [`(${KEY}) 401`, '401'],
  [`token:${KEYS[4]}`, null],
  [`callback https://example.com/cb?token=${KEYS[4]} fails`, 'callback fails'],
  [`${BRAIN_TOKEN} brain`, 'brain'],
]
