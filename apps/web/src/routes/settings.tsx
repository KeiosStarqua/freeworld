import { createFileRoute } from '@tanstack/react-router'
import { Placeholder } from '../screens/Placeholder.tsx'

export const Route = createFileRoute('/settings')({
  component: () => <Placeholder title="Settings" />,
})
