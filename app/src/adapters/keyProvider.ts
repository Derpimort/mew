/* SEC (task 194, the keys law): which provider a key held from the chat box
   is for, read from the one prefix list (logger.ts). Its own module, so only
   Settings, where the key is offered, carries it. A key reads as the first
   provider with a prefix it starts with, so a prefix that extends another
   (sk-ant- extends sk-) sits in an earlier provider or earlier in its own
   list; a row in keys-held-194.test.ts holds every prefix to that. */
import { KEY_PREFIXES, type KeyProvider } from './logger'

export const keyProvider = (key: string) =>
  (Object.keys(KEY_PREFIXES) as KeyProvider[]).find((provider) =>
    KEY_PREFIXES[provider].some((prefix) => key.startsWith(prefix))
  )!
