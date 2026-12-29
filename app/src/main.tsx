import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './ui/tailwind.css'
import './ui/tokens.css'
import './ui/primitives/primitives.css'
import './ui/components/components.css'
import App from './App.tsx'
import { useMew } from './state/store'

void import('./adapters/mcp/bridge').then(({ startMcpBridge }) =>
  startMcpBridge({
    isEnabled: () => useMew.getState().settings.mcpServer,
    onEnabledChange: (cb) =>
      useMew.subscribe((state, previous) => {
        if (state.settings.mcpServer !== previous.settings.mcpServer) cb(state.settings.mcpServer)
      }),
    planMode: () => useMew.getState().settings.planMode,
  })
)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
