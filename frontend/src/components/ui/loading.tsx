// Shown while a page or a list is still loading its data: a spinning ring (blue, the action colour)
// and a word, so it is never animation alone. With reduced motion the ring stands still.
export function Loading({
  text = 'Memuat…',
  size = 'md',
  className = '',
}: {
  text?: string
  size?: 'sm' | 'md'
  className?: string
}) {
  const ring = size === 'sm' ? 'size-4 border-2' : 'size-5 border-[2.5px]'
  const label = size === 'sm' ? 'text-body' : 'text-body-lg'
  return (
    <p role="status" className={`flex items-center gap-3 text-muted ${label} ${className}`}>
      <span
        aria-hidden="true"
        className={`${ring} shrink-0 rounded-full border-line border-t-blue motion-safe:animate-spin`}
      />
      {text}
    </p>
  )
}
