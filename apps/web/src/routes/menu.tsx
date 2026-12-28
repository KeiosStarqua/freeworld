import { createFileRoute } from '@tanstack/react-router'
import { MainMenu } from '../screens/MainMenu.tsx'

export const Route = createFileRoute('/menu')({ component: MainMenu })
