import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { startAppUpdates } from './appUpdates'
import './index.css'
import './redesign.css'
import './kits.css'
import './place-tags.css'
import './layout-hours.css'
import './ai-row.css'
import './period-priorities.css'
import App from './App.tsx'

startAppUpdates()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
import './planner-cleanup.css'
import './goal-numbers.css'
import './multi-places.css'
