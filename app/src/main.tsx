/* first: zod's config, ahead of any chunk that carries zod (SEC 3 rider) */
import './adapters/model/zodJitless'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './ui/tailwind.css'
import './ui/tokens.css'
import './ui/primitives/primitives.css'
import './ui/components/components.css'
import App from './App.tsx'
import { installLinkHook, isTauri } from './adapters/desktop'
import { useMew } from './state/store'
/* SCRATCH (not for merging): a static import from the entry pulls the model contract into main */
import { REMOTE_OFFERS } from './adapters/model/contract'
console.debug('offers', REMOTE_OFFERS.length)

/* on the desktop, a link clicked in chat opens in the system browser (http
   and https only); in a browser tab this adds nothing */
installLinkHook()

if (isTauri()) {
  void import('./adapters/mcp/bridge').then(({ startMcpBridge }) =>
    startMcpBridge({
      isEnabled: () => useMew.getState().settings.mcpServer,
      isHydrated: () => useMew.getState().hydrated,
      onEnabledChange: (cb) =>
        useMew.subscribe((state, previous) => {
          if (state.settings.mcpServer !== previous.settings.mcpServer) cb(state.settings.mcpServer)
        }),
      onHydrated: (cb) =>
        useMew.subscribe((state, previous) => {
          if (state.hydrated !== previous.hydrated) cb()
        }),
      planMode: () => useMew.getState().settings.planMode,
    })
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
