import { Link } from '@tanstack/react-router'
import { ProfilePanel } from './ProfilePanel.tsx'

export function SettingsScreen() {
  return (
    <main className="fw-screen p-4">
      <section
        id="page"
        className="max-h-[85vh] w-full max-w-xl overflow-auto rounded-[21px] border border-sand-line bg-sand text-forest-deep shadow-xl"
      >
        <h1 className="mt-4">Settings</h1>
        <ProfilePanel />
        <p className="mb-4">
          <Link to="/" className="fw-link inline-block">
            Back to menu
          </Link>
        </p>
      </section>
    </main>
  )
}
