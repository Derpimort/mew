/* SEC (task 194, the keys law): a key held from the chat box, offered in
   Settings for the provider its shape names. Kept apart from the fields that
   show it (KeyOfferFields.tsx), so a headless row can drive each act. */
import type { RemoteProvider } from '../../adapters/model/aiAdapter'
import { useMew } from '../../state/store'

/** The line where the serve key goes, while that row is out of view */
export const BRAIN_KEY_WAITS =
  "Your brain's serve key goes here once serve mode is on; the key waits here until you reload."

/** The offer settles: Settings shows its fields as they are stored */
export const settleKeyOffer = () => useMew.setState({ keyOffer: null })

/** The serve key field's save act */
export function saveOfferedServeKey(draft: string) {
  useMew.getState().updateSettings({ brainToken: draft.trim() })
  settleKeyOffer()
}

/** A passing test in the key setup saves the key it tested, for its provider */
export function saveOfferedKey(provider: RemoteProvider, key: string) {
  useMew
    .getState()
    .updateSettings(provider === 'openai' ? { openaiKey: key } : { anthropicKey: key })
  settleKeyOffer()
}
