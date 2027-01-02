import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  CLAUDE_SETUP_URL,
  claudeProbe,
  isTauri,
  openClaudeSetup,
  type AgentProbe,
} from '../../adapters/desktop'
import {
  CLAUDE_NOTE_CODES,
  CLAUDE_PLAN_MODELS,
  CLAUDE_PROBE_FIXES,
  CLAUDE_ROUTE_CHIPS,
  checkClaude,
  claudeCommandFor,
  claudeGuide,
  claudeNoteFor,
  claudeOthersNote,
  claudeProbeState,
  claudeRouteView,
  claudeSignInCheck,
  claudeSignInNote,
  claudeSignedIn,
  claudeVersion,
  isClaudePlanModel,
  type ClaudeSaid,
  type ClaudeStep,
} from '../../adapters/model/claudeProbe'
import { useMew } from '../../state/store'
import { Button } from '../primitives'
import { CommandCopyChip } from './CommandCopyChip'
import { CopyLinkChip } from './CopyLinkChip'
import { recheckOnFocus } from './recheckOnFocus'

export interface ClaudePlanAccessCardProps {
  desktop: boolean
  checked: boolean
  probe: AgentProbe | null
  selectedModel: string
  onModel: (model: string) => void
  /** Probe Claude Code again (the 'Check again' chip). */
  onCheck?: () => void
  /** A check is running: the chip waits for it. */
  checking?: boolean
  /** The check did not answer: its line, shown instead of a fix (a probe
      that did not run says nothing about the install). */
  error?: string
  /** Task 195: the owner chose to run on the plan here, the two credentials set aside. */
  keysAside?: boolean
  /** The owner's tap on the plan-here chip, or on the chip back. */
  onKeysAside?: (on: boolean) => void
}

/* The fix lines, as the card shows them: the same words chat uses (CLAUDE_PROBE_FIXES),
   with the setup page as a link the owner opens. */
function fixLine(state: keyof typeof CLAUDE_PROBE_FIXES): ReactNode {
  if (state === 'missing') {
    return (
      <>
        Install Claude Code from{' '}
        <a
          className="md-link"
          href={CLAUDE_SETUP_URL}
          onClick={(event) => {
            event.preventDefault()
            void openClaudeSetup()
          }}
        >
          code.claude.com/docs/en/setup
        </a>
        , then come back to MEW.
      </>
    )
  }
  return CLAUDE_PROBE_FIXES[state]
}

/* task 314: a line in pieces, each place and command set as code, exactly as the probe
   sent it */
function saidNode(said: ClaudeSaid): ReactNode {
  return said.map((piece, i) => (
    <Fragment key={i}>{typeof piece === 'string' ? piece : <code>{piece.code}</code>}</Fragment>
  ))
}

/* task 314: the one step, where to run it, its command as code with a chip that copies
   exactly that string, and what happens next. MEW shows the command and never runs it. */
function StepRows({ step }: { step: ClaudeStep }) {
  return (
    <div className="plan-step">
      <p className="rs">
        {step.where[0].toUpperCase() + step.where.slice(1)}, {step.lead}:
      </p>
      <div className="plan-cmd">
        <code>{step.command}</code>
        <CommandCopyChip command={step.command} what={step.what} />
      </div>
      <p className="rs">When you come back to MEW, this card checks again.</p>
    </div>
  )
}

/* tasks 195 and 208: the line under the sign-in, as chat would say it, with each command,
   variable and setting name set as code. Task 314: its sign-in commands take this install's
   own first word, so they run as written. */
const NOTE_CODE = new RegExp(`(${CLAUDE_NOTE_CODES.join('|')})`)
function codeNote(note: string, install?: AgentProbe['install']): ReactNode {
  return claudeNoteFor(note, install)
    .split(NOTE_CODE)
    .map((part, i) => (i % 2 ? <code key={i}>{claudeCommandFor(part, install)}</code> : part))
}

export function ClaudePlanAccessCard({
  desktop,
  checked,
  probe,
  selectedModel,
  onModel,
  onCheck,
  checking = false,
  error = '',
  keysAside = false,
  onKeysAside,
}: ClaudePlanAccessCardProps) {
  const state = checked ? claudeProbeState(desktop, probe) : null
  const view = claudeRouteView(probe, keysAside)
  /* task 208: the route's words first, else those for the sign-in Claude Code reports */
  const method = probe?.authMethod
  const note = claudeSignInNote(method, view.note)
  const check = claudeSignInCheck(method, view)
  /* one chip checks again (MEW also checks when its window gets focus back) */
  const checkChip = onCheck && (
    <Button variant="chip" size="sm" onClick={onCheck} disabled={checking}>
      {checking ? 'Checking…' : 'Check again'}
    </Button>
  )
  /* task 195: the owner's one chip, the offer of the plan here or the tap back */
  const routeChip = view.chip && (
    <Button
      variant="chip"
      size="sm"
      onClick={() => onKeysAside?.(view.chip !== 'back')}
      disabled={checking}
    >
      {CLAUDE_ROUTE_CHIPS[view.chip]}
    </Button>
  )
  /* A restored backup can hold a model this list does not offer: show it as unchosen, so
     picking any model is a change that saves. */
  const listed = isClaudePlanModel(selectedModel)
  /* `claude --version` prints "2.1.336 (Claude Code)"; the line names Claude Code once */
  const version = claudeVersion(probe)
  /* task 314: what MEW found and where, the one step with its command, and the notes */
  const guide = state && state !== 'ready' && !error ? claudeGuide(desktop, probe) : null
  const others = claudeOthersNote(probe)
  const install = probe?.install
  /* one status line, mounted from the first render, so each change is heard: the check,
     then what MEW found, then the ready line once the owner's step clears it */
  const summary =
    state === null
      ? 'Checking your Claude Code install…'
      : state === 'ready'
        ? `Claude Code ${version} · ${claudeSignedIn(method, view.said)}.`
        : error || (guide && state !== 'missing' ? saidNode(guide.found) : fixLine(state))
  return (
    <section className="set-card" aria-label="Use your Claude plan">
      <h2>Use your Claude plan</h2>
      <div className="sub">Runs your installed Claude Code, signed in by you.</div>
      <p className={state === null || state === 'ready' ? 'rs' : 'rs plan-fix'} role="status">
        {summary}
      </p>
      {state === null ? null : state !== 'ready' ? (
        <>
          {/* task 312: the setup link in the line above opens the system browser; its
              copy sits beside it, out of the line's spoken status */}
          {!error && state === 'missing' && (
            <CopyLinkChip url={CLAUDE_SETUP_URL} what="the Claude Code setup page" />
          )}
          {guide?.step && <StepRows step={guide.step} />}
          {guide?.notes.map((said, i) => (
            <p key={i} className="rs plan-note">
              {saidNode(said)}
            </p>
          ))}
          {/* the web build has nothing to check; on the desktop, one chip checks again
              (MEW also checks when its window gets focus back) */}
          {state !== 'web' && checkChip}
          {/* after the owner's tap, the chip back stays while the plan's sign-in is out */}
          {view.chip === 'back' && routeChip}
        </>
      ) : (
        <>
          {others && <p className="rs plan-note">{saidNode(others)}</p>}
          {note && <p className="rs plan-fix">{codeNote(note, install)}</p>}
          {routeChip}
          {/* the line's step sends the owner to a terminal or their settings: Check again
              stays beside it */}
          {check && checkChip}
          {/* the model choice shows once the route can run, so every pick here is one a
              turn can use */}
          <label className="rs plan-model">
            Model
            <select
              className="modelsel"
              aria-label="Claude plan model"
              value={selectedModel}
              onChange={(event) => onModel(event.target.value)}
            >
              {!listed && (
                <option value={selectedModel} disabled>
                  Choose a model
                </option>
              )}
              {CLAUDE_PLAN_MODELS.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.label}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    </section>
  )
}

export function ClaudePlanAccess() {
  const updateSettings = useMew((state) => state.updateSettings)
  const selectedModel = useMew((state) => state.settings.claudePlanModel)
  const keysAside = useMew((state) => state.settings.claudeKeysAside === true)
  const [checked, setChecked] = useState(() => !isTauri())
  const [checking, setChecking] = useState(false)
  const [probe, setProbe] = useState<AgentProbe | null>(null)
  const [error, setError] = useState('')
  const alive = useRef(true)
  const inFlight = useRef(false)

  const check = useCallback(() => {
    if (!isTauri() || inFlight.current) return
    inFlight.current = true
    setChecking(true)
    void checkClaude(() => claudeProbe(keysAside))
      .then((result) => {
        if (!alive.current) return
        if ('probe' in result) setProbe(result.probe)
        setError('error' in result ? result.error : '')
      })
      .finally(() => {
        inFlight.current = false
        if (alive.current) {
          setChecked(true)
          setChecking(false)
        }
      })
  }, [keysAside])

  /* Check on open, and again each time the window gets focus back: the owner installs,
     updates or signs in to Claude Code outside MEW, then returns here. */
  useEffect(() => {
    alive.current = true
    check()
    const stop = isTauri() ? recheckOnFocus(window, check) : () => {}
    return () => {
      alive.current = false
      stop()
    }
  }, [check])

  return (
    <ClaudePlanAccessCard
      desktop={isTauri()}
      checked={checked}
      probe={probe}
      selectedModel={selectedModel}
      onModel={(claudePlanModel) => updateSettings({ claudePlanModel })}
      onCheck={check}
      checking={checking}
      error={error}
      keysAside={keysAside}
      onKeysAside={(on) => updateSettings({ claudeKeysAside: on ? true : undefined })}
    />
  )
}
