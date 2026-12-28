import { createFileRoute } from '@tanstack/react-router'
import { CharacterScreen } from '../screens/CharacterScreen.tsx'

export const Route = createFileRoute('/character')({ component: CharacterScreen })
