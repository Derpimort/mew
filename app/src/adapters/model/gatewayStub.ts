/* PERF 4: the AI SDK's default provider, without the Vercel AI Gateway.

   `ai` hands a bare model id string to its default provider, the Vercel AI
   Gateway, and imports that package (with @vercel/oidc, about 52 KB) whether
   or not a call ever does. MEW builds every model with its provider's own
   factory (aiAdapter.ts, buildModel), so vite.config.ts aliases
   `@ai-sdk/gateway` to this file, for the build and for the tests, and the
   package stays out of the ai chunk.

   It exports what `ai` imports from the package and no more: a version of
   `ai` that imports another name fails the build, and a call that reaches
   the gateway fails here with BARE_MODEL_ID. Either way, an SDK upgrade that
   starts to lean on the gateway shows up at once. No gateway runs, so no
   failure is a gateway's: the error checks `ai` makes on every failure
   answer no, and a provider's own failure passes through unchanged. */

export const BARE_MODEL_ID =
  'MEW builds its own provider models; a bare model id string reached the AI SDK'

function refuse(_modelId?: string): never {
  throw new Error(BARE_MODEL_ID)
}

/** The provider `ai` falls back to for a model id string: every model it
    would make refuses. */
export const gateway = Object.assign((modelId: string): never => refuse(modelId), {
  languageModel: refuse,
  embeddingModel: refuse,
  textEmbeddingModel: refuse,
  imageModel: refuse,
  transcriptionModel: refuse,
  speechModel: refuse,
  rerankingModel: refuse,
  videoModel: refuse,
})

/** What `ai` re-exports as createGateway: the same refusing provider. */
export function createGateway(): typeof gateway {
  return gateway
}

/** `ai` asks this of every failure it retries. */
export class GatewayError extends Error {
  static isInstance(error: unknown): error is GatewayError {
    return error instanceof GatewayError
  }
}

/** `ai` asks this of every failure it reports. */
export class GatewayAuthenticationError extends Error {
  static isInstance(error: unknown): error is GatewayAuthenticationError {
    return error instanceof GatewayAuthenticationError
  }
}
