import { createContext } from 'react'

/* The id of the visible title beside a switch. A Settings row provides it, so the
   switch is named by the words a sighted user reads next to it (WCAG 4.1.2 name,
   2.5.3 label in name) and a new row's switch is named without anyone
   remembering to. A switch outside a row names itself (`title`). */
export const SwitchLabelContext = createContext<string | undefined>(undefined)
