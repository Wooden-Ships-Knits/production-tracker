import { useAuth } from '../../lib/auth.ts'

/** "PA" for Parwati, "BS" for Budi Santoso. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const letters = words.length > 1 ? `${words[0]![0]}${words[1]![0]}` : (words[0] ?? '?').slice(0, 2)
  return letters.toUpperCase()
}

/** Who is logged in (initials + username) with a log-out button, for a screen's header. */
export default function UserChip() {
  const { user, logout } = useAuth()
  if (!user) return null
  return (
    <div className="flex shrink-0 items-center gap-3">
      <span
        aria-hidden="true"
        className="grid size-10 place-items-center rounded-full bg-blue-soft text-body-sm font-semibold text-blue"
      >
        {initials(user.name)}
      </span>
      <span className="text-body-lg font-medium text-ink">{user.username}</span>
      <button
        type="button"
        aria-label={`Keluar (${user.username})`}
        title="Keluar"
        onClick={(e) => {
          e.currentTarget.blur()
          void logout()
        }}
        className="grid size-10 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-ink"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 17l5-5-5-5M21 12H9" />
        </svg>
      </button>
    </div>
  )
}
