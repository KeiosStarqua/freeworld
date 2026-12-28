import { Placeholder } from './Placeholder.tsx'

export function GameScreen({ worldId }: { worldId: string }) {
  return (
    <Placeholder title="Play">
      <p>World: {worldId}</p>
    </Placeholder>
  )
}
