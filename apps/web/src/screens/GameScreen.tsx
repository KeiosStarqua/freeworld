import { useRuntime, useRuntimeStore } from '../app/runtime.tsx'
import { ChatDock, ChatToggle } from '../features/chat/index.ts'
import { Corrections } from '../widgets/corrections/Corrections.tsx'
import { GameCanvas } from '../widgets/game-canvas/GameCanvas.tsx'
import { Hotbar } from '../widgets/hotbar/Hotbar.tsx'
import { Hud } from '../widgets/hud/Hud.tsx'
import { KeyboardCapture } from '../widgets/key-capture/KeyboardCapture.tsx'
import { MenuBar } from '../widgets/menu-bar/MenuBar.tsx'
import { NetworkStatus } from '../widgets/network-status/NetworkStatus.tsx'
import { SidePanel } from '../widgets/side-panel/SidePanel.tsx'
import { StartChooser } from '../widgets/start-chooser/StartChooser.tsx'
import { Toast } from '../widgets/toast/Toast.tsx'

// Main game screen: renders the imperative canvas plus every overlay widget, with the
// legacy DOM order/ids and data-testid contract.
export function GameScreen(_props: { worldId?: string }) {
  const runtime = useRuntime()
  const locale = useRuntimeStore((s) => s.locale)
  void locale
  return (
    <>
      <GameCanvas />
      <Hud>
        <MenuBar />
        <Hotbar />
        <Toast />
        <Corrections />
        <NetworkStatus />
        <section
          id="chat"
          aria-label={runtime.tr('chat.title')}
          className="pointer-events-none absolute bottom-[35px] left-[23px] z-[5] flex flex-col items-start gap-2 narrow:left-3 coarse:bottom-[252px]"
        >
          <ChatToggle />
          <ChatDock />
        </section>
      </Hud>
      <SidePanel />
      <StartChooser />
      <KeyboardCapture />
    </>
  )
}
