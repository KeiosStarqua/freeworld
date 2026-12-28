import { createFileRoute } from '@tanstack/react-router'
import { GameScreen } from '../screens/GameScreen.tsx'

export const Route = createFileRoute('/')({ component: GameScreen })
