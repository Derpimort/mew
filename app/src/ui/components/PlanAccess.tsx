import { useEffect, useState, useSyncExternalStore } from 'react'
import { CHATGPT_USAGE_URL, isTauri } from '../../adapters/desktop'
import {
  listChatGptModels,
  signInWithChatGpt,
  signOutOfChatGpt,
  chatGptStatus,
  type ChatGptAccount,
  type ChatGptModel,
} from '../../adapters/chatgpt'
import {
  getChatGptPlanIssue,
  setChatGptPlanIssue,
  subscribeChatGptPlanIssue,
  type ChatGptPlanIssue,
} from '../../adapters/model/planState'
import { useMew } from '../../state/store'
import { CHATGPT_SIGN_IN } from '../../adapters/signInLink'
import { Button } from '../primitives'
import { SignInLinkChip } from './SignInLinkChip'
import { CopyLinkChip } from './CopyLinkChip'

export interface PlanAccessCardProps {
  desktop: boolean
  account: ChatGptAccount | null
  models: ChatGptModel[]
  selectedModel: string
  issue: ChatGptPlanIssue
  busy: boolean
  error: string
  onContinue: () => void
  onSignOut: () => void
  onModel: (model: string) => void
  onManage: () => void
  onUseKey: () => void
}

export function PlanAccessCard({
  desktop,
  account,
  models,
  selectedModel,
  issue,
  busy,
  error,
  onContinue,
  onSignOut,
  onModel,
  onManage,
  onUseKey,
}: PlanAccessCardProps) {
  const visibleAccount = issue === 'signed-out' ? null : account
  return (
    <section className="set-card" aria-label="Use your ChatGPT plan">
      <h2>Use your ChatGPT plan</h2>
      <div className="sub">Run MEW with your ChatGPT plan, without an API key.</div>
      {!desktop ? (
        <p className="rs">
          Open MEW on your desktop to connect a plan. Your keyless assistant stays available here.
        </p>
      ) : (
        <>
          {error && (
            <p className="rs" role="status">
              {error}
            </p>
          )}
          {issue === 'not-eligible' && (
            <p className="rs" role="status">
              Choose My key to keep planning here, or ask your workspace admin about enabling plan
              sharing for this account.
            </p>
          )}
          {issue === 'usage-limit' && (
            <p className="rs" role="status">
              This ChatGPT plan has reached its shared usage limit. Open Manage usage to review it;
              your week stays on this device.
            </p>
          )}
          {issue === 'signed-out' && (
            <p className="rs" role="status">
              The saved ChatGPT session expired. Choose Continue with ChatGPT to sign in again.
            </p>
          )}
          {!visibleAccount ? (
            <>
              <Button onClick={onContinue} disabled={busy} data-oai-siwc-button>
                {busy ? 'Opening ChatGPT…' : 'Continue with ChatGPT'}
              </Button>
              {/* task 296: beside the tap that opened the browser */}
              <SignInLinkChip host={CHATGPT_SIGN_IN} />
            </>
          ) : (
            <>
              <p className="rs">
                {visibleAccount.email
                  ? `Signed in as ${visibleAccount.email}.`
                  : 'Signed in to ChatGPT.'}
              </p>
              <p className="rs">
                {visibleAccount.storage === 'OS secret store'
                  ? 'Your renewal credential stays in your OS secret store.'
                  : 'Your sign-in credential stays in a file only you can read (0600), because Linux secure storage is unavailable.'}
              </p>
              {!visibleAccount.planUsage && (
                <p className="rs" role="status">
                  Turn on plan sharing for this account to use it here, or choose My key.
                </p>
              )}
              {visibleAccount.planUsage && (
                <label className="rs plan-model">
                  Model
                  <select
                    className="modelsel"
                    aria-label="ChatGPT plan model"
                    value={selectedModel}
                    onChange={(event) => onModel(event.target.value)}
                  >
                    {models.map((model) => (
                      <option key={model.slug} value={model.slug}>
                        {model.label}
                      </option>
                    ))}
                    {models.length === 0 && <option value={selectedModel}>{selectedModel}</option>}
                  </select>
                </label>
              )}
              <div className="plan-actions">
                {!visibleAccount.planUsage ? (
                  <>
                    <Button onClick={onContinue} disabled={busy} data-oai-siwc-button>
                      {busy ? 'Opening ChatGPT…' : 'Enable ChatGPT plan use'}
                    </Button>
                    <SignInLinkChip host={CHATGPT_SIGN_IN} />
                  </>
                ) : (
                  <>
                    <Button onClick={onManage}>Manage usage</Button>
                    <CopyLinkChip url={CHATGPT_USAGE_URL} what="the ChatGPT usage page" />
                  </>
                )}
                <Button onClick={onSignOut} disabled={busy}>
                  Sign out
                </Button>
                {(issue || !visibleAccount.planUsage) && <Button onClick={onUseKey}>My key</Button>}
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}

export function ChatGptPlanAccess() {
  const updateSettings = useMew((state) => state.updateSettings)
  const selectedModel = useMew((state) => state.settings.chatgptPlanModel)
  const [account, setAccount] = useState<ChatGptAccount | null>(null)
  const [models, setModels] = useState<ChatGptModel[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const issue = useSyncExternalStore(subscribeChatGptPlanIssue, getChatGptPlanIssue)

  useEffect(() => {
    if (!isTauri()) return
    void chatGptStatus()
      .then(async (status) => {
        setAccount(status)
        if (status?.planUsage) setModels(await listChatGptModels())
      })
      .catch((reason: unknown) =>
        setError(
          reason instanceof Error
            ? reason.message
            : 'ChatGPT sign-in is unavailable; restart MEW and try again.'
        )
      )
  }, [])

  const connect = async () => {
    setBusy(true)
    setError('')
    setChatGptPlanIssue(null)
    try {
      const next = await signInWithChatGpt()
      setAccount(next)
      setModels(next.planUsage ? await listChatGptModels() : [])
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Choose Continue with ChatGPT to try again.'
      )
    } finally {
      setBusy(false)
    }
  }

  const signOut = async () => {
    setBusy(true)
    setError('')
    try {
      const result = await signOutOfChatGpt()
      setAccount(null)
      setModels([])
      setChatGptPlanIssue(null)
      if (result && !result.remoteRevoked) {
        setError(
          'Signed out on this device. Open Manage usage in ChatGPT to confirm the app is disconnected there too.'
        )
      }
    } catch {
      setError('Sign out did not finish; try again so the local credentials are removed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <PlanAccessCard
      desktop={isTauri()}
      account={account}
      models={models}
      selectedModel={selectedModel}
      issue={issue}
      busy={busy}
      error={error}
      onContinue={() => void connect()}
      onSignOut={() => void signOut()}
      onModel={(chatgptPlanModel) => updateSettings({ chatgptPlanModel })}
      onManage={() =>
        void import('../../adapters/desktop').then((desktop) => desktop.openChatGptUsage())
      }
      onUseKey={() => updateSettings({ modelAccess: 'key' })}
    />
  )
}
