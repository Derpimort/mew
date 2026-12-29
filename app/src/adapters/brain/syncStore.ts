export interface ChatDigest {
  dayKey: string
  lines: string[]
  ts: number
}

/** Local tables that support brain sync. This stays separate from StoragePort
    so the unused Core vehicle keeps its existing contract. */
export interface BrainSyncStore {
  putChatDigest(digest: ChatDigest): Promise<void>
  loadChatDigest(dayKey: string): Promise<ChatDigest | null>
  loadChatDigests(): Promise<ChatDigest[]>
  getSyncValue(key: string): Promise<unknown>
  putSyncValue(key: string, value: unknown): Promise<void>
}

export function createMemoryBrainSyncStore(): BrainSyncStore {
  const digests = new Map<string, ChatDigest>()
  const kv = new Map<string, unknown>()
  return {
    async putChatDigest(digest) {
      digests.set(digest.dayKey, digest)
    },
    async loadChatDigest(dayKey) {
      return digests.get(dayKey) ?? null
    },
    async loadChatDigests() {
      return [...digests.values()].sort((a, b) => a.dayKey.localeCompare(b.dayKey))
    },
    async getSyncValue(key) {
      return kv.get(key)
    },
    async putSyncValue(key, value) {
      kv.set(key, value)
    },
  }
}
