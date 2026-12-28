import { createFileRoute } from '@tanstack/react-router'
import { GameScreen } from '../screens/GameScreen.tsx'

export const Route = createFileRoute('/play/$worldId')({
  component: function PlayRoute() {
    const { worldId } = Route.useParams()
    return <GameScreen worldId={worldId} />
  },
})
