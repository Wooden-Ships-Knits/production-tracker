import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
// PropertyVue type: Red Hat Display headings, DM Sans body, Fira Code for codes.
import '@fontsource/red-hat-display/600.css'
import '@fontsource/red-hat-display/700.css'
import '@fontsource/red-hat-display/900.css'
import '@fontsource/dm-sans/400.css'
import '@fontsource/dm-sans/500.css'
import '@fontsource/dm-sans/600.css'
import '@fontsource/dm-sans/700.css'
import '@fontsource/fira-code/400.css'
import './index.css'
import App from './App.tsx'
import { Toaster } from './components/ui/toast.tsx'
import AuthProvider from './pages/shared/AuthProvider.tsx'

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
        {/* Shared toasts (shadcn Toast on Base UI): toast.add() from any screen. */}
        <Toaster />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
