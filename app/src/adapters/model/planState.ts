export type ChatGptPlanIssue = 'not-eligible' | 'usage-limit' | 'signed-out' | null

let issue: ChatGptPlanIssue = null
const listeners = new Set<() => void>()

export function getChatGptPlanIssue(): ChatGptPlanIssue {
  return issue
}

export function subscribeChatGptPlanIssue(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setChatGptPlanIssue(next: ChatGptPlanIssue): void {
  if (issue === next) return
  issue = next
  for (const listener of listeners) listener()
}

function errorCode(error: unknown): string {
  if (!error || typeof error !== 'object') return ''
  const record = error as { code?: unknown; responseBody?: unknown; cause?: unknown }
  if (typeof record.code === 'string') return record.code
  if (typeof record.responseBody === 'string') {
    try {
      const body = JSON.parse(record.responseBody) as { error?: { code?: unknown } }
      if (typeof body.error?.code === 'string') return body.error.code
    } catch {
      return ''
    }
  }
  return errorCode(record.cause)
}

export function noteChatGptPlanError(error: unknown): void {
  switch (errorCode(error)) {
    case 'subscription_sharing_user_not_eligible':
      setChatGptPlanIssue('not-eligible')
      break
    case 'subscription_sharing_usage_limit_exceeded':
      setChatGptPlanIssue('usage-limit')
      break
    case 'subscription_sharing_invalid_user':
      setChatGptPlanIssue('signed-out')
      break
  }
}
