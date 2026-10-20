import React from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import './styles.css'
import { isNative, requestPersistentStorage } from './lib/platform'

// The service worker only makes sense when served over http(s); inside the Capacitor shell the
// assets are bundled with the app (capacitor:// scheme), where SW registration is unsupported.
if (!isNative()) registerSW({ immediate: true })
void requestPersistentStorage()

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
