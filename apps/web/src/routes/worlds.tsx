import { createFileRoute } from '@tanstack/react-router'
import { WorldSelection } from '../screens/WorldSelection.tsx'

export const Route = createFileRoute('/worlds')({ component: WorldSelection })
