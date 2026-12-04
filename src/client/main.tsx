import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app.css'
import { applyUiZoom, readUiZoom } from './ui-zoom.ts'
import { App } from './App.tsx'

applyUiZoom(readUiZoom(), false)

const container = document.getElementById('root')
if (container) {
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
