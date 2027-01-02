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
