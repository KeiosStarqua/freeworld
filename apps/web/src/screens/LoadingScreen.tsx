import { t } from '@freeworld/ui'

export function LoadingScreen({ error }: { error?: string | null }) {
  return (
    <div
      id="boot"
      data-testid="boot"
      className="fw-screen"
      style={{ zIndex: 40 }}
      role="status"
      aria-live="polite"
    >
      <strong className="fw-title">FreeWorld</strong>
      <p>
        {error
          ? `${t('en', 'app.webglError')} ${error}`
          : t('en', 'app.loading')}
      </p>
    </div>
  )
}
