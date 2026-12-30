/* SEC (task 194, the keys law): the two fields Settings opens with a key held
   from the chat box. Each is a plain function of its props, so a headless row
   can call it and drive its handlers (keyOffer.ts holds the acts). */
import { keyProvider } from '../../adapters/keyProvider'
import type { Settings } from '../../domain/types'
import { ApiKeySetupFlow } from './ApiKeySetupFlow'
import { saveOfferedKey, saveOfferedServeKey, settleKeyOffer } from './keyOffer'

/** The serve key's field, with the offered key in it */
export function OfferedServeKey({ offered }: { offered: string }) {
  return (
    <span className="keyfield">
      <input
        autoFocus
        type="password"
        placeholder="serve API key"
        defaultValue={offered}
        onBlur={(e) => saveOfferedServeKey(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
      />
    </span>
  )
}

/** The key setup at "Paste & test", with an offered Anthropic or OpenAI key in
    its field. A passing test saves it (onDone); closing the setup keeps the
    key that is stored (onClose). A brain key goes to the serve key row. */
export function OfferedKeySetup({ offer, settings }: { offer: string; settings: Settings }) {
  const provider = keyProvider(offer)
  if (provider === 'brain') return null
  return (
    <ApiKeySetupFlow
      provider={provider}
      model={provider === 'openai' ? settings.openaiModel : settings.anthropicModel}
      initialStep={2}
      initialKey={offer}
      onClose={settleKeyOffer}
      onDone={(key) => saveOfferedKey(provider, key)}
    />
  )
}
