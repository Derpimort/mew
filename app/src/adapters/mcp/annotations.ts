const READ_ONLY = new Set([
  'find_slot',
  'suggest_slots',
  'analyze_day',
  'query_brain',
  'list_blocks',
])

export interface McpToolAnnotations {
  readOnlyHint: boolean
  destructiveHint: boolean
  idempotentHint: boolean
  openWorldHint: false
}

export function toolAnnotations(name: string): McpToolAnnotations {
  const readOnly = READ_ONLY.has(name)
  return {
    readOnlyHint: readOnly,
    destructiveHint: !readOnly,
    idempotentHint: readOnly,
    openWorldHint: false,
  }
}
