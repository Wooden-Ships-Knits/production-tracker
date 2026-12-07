interface StatusBarProps {
  online: boolean
  pending: number
}

export default function StatusBar({ online, pending }: StatusBarProps) {
  return (
    <div className="flex flex-col items-end gap-1 text-right" aria-live="polite">
      <span className="flex items-center gap-2 text-lg font-semibold">
        <span className={`size-3 rounded-full ${online ? 'bg-ok-on-dark' : 'bg-crit-on-dark'}`} aria-hidden="true" />
        {online ? 'Terhubung' : 'Offline'}
      </span>
      <span className={`text-base tabular-nums ${pending > 0 ? 'font-semibold text-sun' : 'text-navy-4'}`}>
        {pending > 0 ? `${pending} scan menunggu terkirim` : 'Semua scan terkirim'}
      </span>
    </div>
  )
}
