import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { RouterProvider } from './app/router'
import { SessionProvider } from './app/session'
import { startTheme } from './app/theme'
import { SheetProvider } from './ui/Sheet'
import { ToastProvider } from './ui/Toast'
import { ViewerProvider } from './ui/Viewer'
import './styles/tokens.css'
import './styles/app.css'
import './styles/chrome.css'

const container = document.getElementById('root')
if (!container) throw new Error('#root is missing from index.html')

// Light or dark is decided before the first screen is drawn, behind the navy splash.
startTheme()

createRoot(container).render(
  <StrictMode>
    {/* Identity and configuration come from the API; the router owns where you
        are; toasts and sheets are opened from anywhere below. */}
    <SessionProvider>
      <RouterProvider>
        <ToastProvider>
          <SheetProvider>
            <ViewerProvider>
              <App />
            </ViewerProvider>
          </SheetProvider>
        </ToastProvider>
      </RouterProvider>
    </SessionProvider>
  </StrictMode>,
)
