/* SEC (task 194, the keys law): the two fields Settings opens with a key held
   from the chat box. Each is a plain function of its props, so a headless row
   can call it and drive its handlers (keyOffer.ts holds the acts). */
import { keyProvider } from '../../adapters/keyProvider'
import type { Settings } from '../../domain/types'
import { Button } from '../primitives'
import { ApiKeySetupFlow } from './ApiKeySetupFlow'
import { saveOfferedKey, saveOfferedServeKey, settleKeyOffer } from './keyOffer'

/** The serve key's field, with the offered key in it as a draft (review Y2).
    Its save act is the form's submit: Enter in the field, or "save". Escape
    keeps the stored key and settles the offer. Leaving the field keeps the
    draft on screen and writes nothing, so closing Settings or leaving the
    page keeps the stored key too. */
export function OfferedServeKey({ offered }: { offered: string }) {
  return (
    <form
      style={{ display: 'contents' }}
      onSubmit={(e) => {
        e.preventDefault()
        const field = e.currentTarget.elements.namedItem('serveKey') as HTMLInputElement | null
        saveOfferedServeKey(field?.value ?? '')
      }}
    >
      <span className="keyfield">
        <input
          name="serveKey"
          autoFocus
          type="password"
          placeholder="serve API key"
          aria-label="Serve key"
          defaultValue={offered}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              settleKeyOffer()
            }
          }}
        />
      </span>
      <Button type="submit" variant="primary" size="sm">
        save
      </Button>
    </form>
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
