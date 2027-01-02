import { READ_ONLY_TOOLS } from '../model/readOnly'

export interface McpToolAnnotations {
  readOnlyHint: boolean
  destructiveHint: boolean
  idempotentHint: boolean
  openWorldHint: false
}

export function toolAnnotations(name: string): McpToolAnnotations {
  const readOnly = READ_ONLY_TOOLS.has(name)
  return {
    readOnlyHint: readOnly,
    destructiveHint: !readOnly,
    idempotentHint: readOnly,
    openWorldHint: false,
  }
}
