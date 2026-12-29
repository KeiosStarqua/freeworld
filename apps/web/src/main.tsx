import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { bootstrap } from './app/bootstrap.ts'
import { AppProviders } from './app/providers.tsx'
import './shared/styles/tailwind.css'

const container = document.getElementById('root')
if (!container) throw new Error('Missing #root element')

const runtime = bootstrap()
createRoot(container).render(
  <StrictMode>
    <AppProviders runtime={runtime} />
  </StrictMode>,
)
