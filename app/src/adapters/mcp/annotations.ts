/* tools whose call leaves the week, inbox, memory and settings as they are;
   offer_choices and propose_scenarios post chips, and the owner's tap acts.
   propose_day sets the day with apply, so it stays with the changes */
const READ_ONLY = new Set([
  'find_slot',
  'suggest_slots',
  'analyze_day',
  'query_brain',
  'list_blocks',
  'get_planning_context',
  'offer_choices',
  'propose_scenarios',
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
