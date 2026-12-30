/* SEC (task 194, the keys law): a key held from the chat box, offered in
   Settings for the provider its shape names. Kept apart from the fields that
   show it (KeyOfferFields.tsx), so a headless row can drive each act.

   Review Y2: the offered key is a draft in its field until that field's own
   save act: a passing test in the key setup, or Enter or "save" on the serve
   key. Escape, closing the setup, leaving the field, closing Settings and
   leaving the page all keep the key that is stored, and a decline writes no
   blank. */
import type { RemoteProvider } from '../../adapters/model/aiAdapter'
import { useMew } from '../../state/store'

/** The line where the serve key goes, while that row is out of view, in the
    names Settings shows (review Y1) */
export const BRAIN_KEY_WAITS =
  'This key goes in Serve key, which shows once Brain is on with My gbrain or Supabase. It waits here until you reload.'

/** The offer settles: Settings shows its fields as they are stored */
export const settleKeyOffer = () => useMew.setState({ keyOffer: null })

/** The serve key field's save act. A blank draft saved is a decline: the
    stored key stays (the serve key's own edit, with no offer, still takes a
    blank for a local serve) */
export function saveOfferedServeKey(draft: string) {
  const key = draft.trim()
  if (key) useMew.getState().updateSettings({ brainToken: key })
  settleKeyOffer()
}

/** A passing test in the key setup saves the key it tested, for its provider */
export function saveOfferedKey(provider: RemoteProvider, key: string) {
  useMew
    .getState()
    .updateSettings(provider === 'openai' ? { openaiKey: key } : { anthropicKey: key })
  settleKeyOffer()
}
