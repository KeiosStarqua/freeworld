import { t } from '@freeworld/ui'

export function LoadingScreen({ error }: { error?: string | null }) {
  return (
    <div
      id="boot"
      data-testid="boot"
      className="fw-screen z-40 touch-none bg-[#193937] text-center"
      role="status"
      aria-live="polite"
    >
      <strong className="fw-title text-[46px]">FreeWorld</strong>
      <p className="max-w-[480px]">
        {error ? `${t('en', 'app.webglError')} ${error}` : t('en', 'app.loading')}
      </p>
    </div>
  )
}
