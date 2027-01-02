/* Guided in-app API-key setup (#161). A three-step modal — Why? → Get key →
   Paste & test — that turns the dense Privacy & model form into a path a
   first-time user can follow. It changes nothing on its own: the key it gathers
   is handed back via onDone and only the SettingsPage executor writes it; the
   Test step runs a HARMLESS listing probe (validate.ts), never a chat turn, so
   nothing is scheduled and no generation is spent. Close (Esc / backdrop / ✕)
   and the rules floor is exactly where it was — zero-key usability is untouched.

   Provider-aware: the card already offers Anthropic or OpenAI, so the flow
   reads the active provider and points Step 2 at the right keys page. Tokens +
   primitives only (Button, .keyfield, the same vars the cards use). */

import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../primitives'
import { LinkNoteSlot } from './LinkNote'
import { useLayer } from '../layers'
import { KeyProbeField } from './KeyProbeField'
import { CopyLinkChip } from './CopyLinkChip'
import { isTauri } from '../../adapters/desktop'
import type { RemoteProvider } from '../../adapters/model'
import { consoleUrl, validateKey } from '../../adapters/model/validate'

type Step = 0 | 1 | 2
const STEPS = ['Why?', 'Get a key', 'Paste & test'] as const

export interface ApiKeySetupFlowProps {
  provider: RemoteProvider
  /** The model id to confirm during the probe (so a bad model id surfaces in
      setup, not on the first turn). Defaults to the provider's contract model. */
  model?: string
  /** Called with the validated key once the probe passes — the parent saves it
      (the only mutation path) and closes the flow. */
  onDone: (key: string) => void
  onClose: () => void
  /** Injected only by tests; production uses the global fetch. */
  validate?: typeof validateKey
  /** Which step to open on: the beginning (0), or "Paste & test" (2) for a
      key held from the chat box (task 194); a test renders any step directly
      (the headless env can't click through). */
  initialStep?: Step
  /** The key "Paste & test" opens with, for the owner to test (task 194). */
  initialKey?: string
}

const HOST_LABEL: Record<RemoteProvider, string> = { anthropic: 'Anthropic', openai: 'OpenAI' }

/** Terse, copy-pasteable instructions for the provider's console — handed to the
    clipboard so a user on another device (or reading to someone) has the steps. */
function instructionsFor(provider: RemoteProvider): string {
  return provider === 'openai'
    ? [
        '1. Open platform.openai.com/api-keys',
        '2. Sign in, then "Create new secret key"',
        '3. Copy the key (starts with sk-) and paste it into MEW',
      ].join('\n')
    : [
        '1. Open console.anthropic.com/keys',
        '2. Sign in, then "Create Key"',
        '3. Copy the key (starts with sk-ant-) and paste it into MEW',
      ].join('\n')
}

export function ApiKeySetupFlow({
  provider,
  model,
  onDone,
  onClose,
  validate = validateKey,
  initialStep = 0,
  initialKey,
}: ApiKeySetupFlowProps) {
  const [step, setStep] = useState<Step>(initialStep)
  const [copied, setCopied] = useState(false)
  const dialogRef = useRef<HTMLDivElement>(null)
  const host = HOST_LABEL[provider]
  /* task 312: on the desktop the keys page opens in the system browser, and its
     chip copies it; a note for that address points at the chip */
  const copyDoor = isTauri() ? consoleUrl(provider) : undefined

  /* a dialog on the app's layers (task 91; WCAG 2.1 keyboard + focus): focus
     moves into it on open, Tab stays inside, the page behind is inert, Esc
     closes it, and focus goes back to whatever had it */
  useLayer(true, {
    root: () => dialogRef.current,
    modal: true,
    close: onClose,
    initial: () => dialogRef.current,
  })

  const copyInstructions = async () => {
    try {
      await navigator.clipboard?.writeText(instructionsFor(provider))
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      /* clipboard blocked (no permission / insecure context) — the visible link
         is the fallback; nothing to surface. */
    }
  }

  const body = (
    <div
      className={portalShell()}
      data-pet={portalAttr('data-pet')}
      data-uifont={portalAttr('data-uifont')}
    >
      <div
        className="aks-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose()
        }}
      >
        <div
          ref={dialogRef}
          className="aks-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="aks-title"
          tabIndex={-1}
          data-link-place="keys"
        >
          <div className="aks-head">
            <div>
              <h2 id="aks-title" className="aks-title">
                Set up AI
              </h2>
              <div className="aks-sub">
                Your own {host} key unlocks natural language — and it never leaves this device.
              </div>
            </div>
            <button type="button" className="aks-x" aria-label="Close setup" onClick={onClose}>
              ✕
            </button>
          </div>

          <ol className="aks-steps" aria-hidden>
            {STEPS.map((label, i) => (
              <li
                key={label}
                className={'aks-dot' + (i === step ? ' on' : '') + (i < step ? ' done' : '')}
              >
                <span className="aks-dot-n">{i + 1}</span>
                <span className="aks-dot-l">{label}</span>
              </li>
            ))}
          </ol>

          <div className="aks-panel">
            {step === 0 && (
              <div className="aks-step">
                <p className="aks-lead">Why connect a key?</p>
                <p className="aks-copy">
                  Without one, MEW already plans from plain phrases — "block 90m for the deck
                  tomorrow" just works. A key lets MEW understand looser, longer asks and hold a
                  real back-and-forth about your week.
                </p>
                <p className="aks-copy aks-floor">
                  You can skip this anytime. The keyless floor stays — nothing breaks without a key.
                </p>
              </div>
            )}

            {step === 1 && (
              <div className="aks-step">
                <p className="aks-lead">Get a key from {host}</p>
                <p className="aks-copy">
                  Keys are free to create and live in your {host} account. Open the keys page, make
                  one, and copy it.
                </p>
                <div className="aks-row">
                  <a
                    className="btn btn-primary btn-sm"
                    href={consoleUrl(provider)}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Open {host} keys ↗
                  </a>
                  <Button variant="ghost" size="sm" onClick={() => void copyInstructions()}>
                    {copied ? 'copied ✓' : 'copy steps'}
                  </Button>
                  {copyDoor && <CopyLinkChip url={copyDoor} what={`the ${host} keys page`} />}
                </div>
                {/* a keys page the desktop could not open says so here, in the dialog */}
                <LinkNoteSlot place="keys" door={copyDoor} />
                <p className="aks-copy aks-floor">
                  It opens in a new tab — come back here when you have the key.
                </p>
              </div>
            )}

            {step === 2 && (
              <div className="aks-step">
                <p className="aks-lead">Paste & test</p>
                <p className="aks-copy">
                  Paste the key below and test it. The test only checks that {host} accepts it — it
                  doesn't touch your week.
                </p>
                <KeyProbeField
                  provider={provider}
                  model={model}
                  onValidated={onDone}
                  validate={validate}
                  initialKey={initialKey}
                />
              </div>
            )}
          </div>

          <div className="aks-foot">
            <button
              type="button"
              className="navlink"
              onClick={() => (step === 0 ? onClose() : setStep((s) => (s - 1) as Step))}
            >
              {step === 0 ? 'cancel' : '← back'}
            </button>
            {step < 2 ? (
              <Button variant="primary" size="sm" onClick={() => setStep((s) => (s + 1) as Step)}>
                next →
              </Button>
            ) : (
              <span className="aks-foot-hint">paste a key and test it to finish</span>
            )}
          </div>
        </div>
      </div>
    </div>
  )

  // Portal to <body> so the dialog escapes the settings grid's stacking + overflow.
  return typeof document !== 'undefined' ? createPortal(body, document.body) : body
}

/* The app root carries the theme classes (`stl nx ns sys [sys--light]`) and the
   pet/font data-attrs that the tokens + `.stl`-scoped primitives resolve against.
   A body-level portal lands OUTSIDE that root, so we mirror them onto the portal
   shell — read live from the existing root so the modal always matches the
   current theme without re-subscribing to the store. */
function rootEl(): HTMLElement | null {
  return typeof document !== 'undefined'
    ? document.querySelector<HTMLElement>('[data-pet].stl')
    : null
}
function portalShell(): string {
  const cls = rootEl()?.className
  // keep only the theme-bearing tokens; drop any layout/height classes a root might carry
  const keep = new Set(['stl', 'nx', 'ns', 'sys', 'sys--light'])
  const base = (cls ?? 'stl nx ns sys')
    .split(/\s+/)
    .filter((c) => keep.has(c))
    .join(' ')
  return `${base} aks-portal`
}
function portalAttr(name: 'data-pet' | 'data-uifont'): string | undefined {
  return rootEl()?.getAttribute(name) ?? (name === 'data-pet' ? 'cat' : undefined)
}
