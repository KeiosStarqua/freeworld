import { createFileRoute } from '@tanstack/react-router'
import { Placeholder } from '../screens/Placeholder.tsx'

export const Route = createFileRoute('/character')({
  component: () => <Placeholder title="Character" />,
})
