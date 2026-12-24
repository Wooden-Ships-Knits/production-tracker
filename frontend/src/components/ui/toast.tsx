import { Toast } from '@base-ui/react/toast'
import { manager, type ToastType } from './toast-manager.ts'

// The shadcn "base" Toast (https://ui.shadcn.com/docs/components/base/toast), built on the Base UI
// Toast primitive like shadcn's, but styled with the PropertyVue tokens of index.css. Usage, as in
// shadcn: render <Toaster /> once (main.tsx), then call toast.add({ title, description, type })
// (toast-manager.ts) from anywhere, also outside React. Each toast hides by itself after its timeout.

/** Status is never colour alone: every type has a glyph next to the words. */
const TONE: Record<ToastType, { mark: string; className: string }> = {
  success: { mark: '✓', className: 'bg-kale-soft text-kale-ink' },
  info: { mark: 'i', className: 'bg-blue-soft text-blue' },
  warning: { mark: '!', className: 'bg-sun-soft text-sun-ink' },
  error: { mark: '✕', className: 'bg-red-soft text-red' },
}

/** Stacked toasts, newest in front; hovering or focusing them spreads the stack out. The
 * transform and swipe classes are Base UI's top-anchored Tailwind demo, placed top right; a toast
 * slides in from the right edge (right to left) and leaves the same way. */
const ROOT =
  "[--gap:0.75rem] [--peek:0.75rem] [--scale:calc(max(0,1-(var(--toast-index)*0.1)))] [--shrink:calc(1-var(--scale))] [--height:var(--toast-frontmost-height,var(--toast-height))] [--offset-y:calc(var(--toast-offset-y)+(var(--toast-index)*var(--gap))+var(--toast-swipe-movement-y))] absolute top-0 right-0 left-auto z-[calc(1000-var(--toast-index))] mr-0 w-full origin-top [transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--toast-swipe-movement-y)+(var(--toast-index)*var(--peek))+(var(--shrink)*var(--height))))_scale(var(--scale))] select-none after:absolute after:bottom-full after:left-0 after:h-[calc(var(--gap)+1px)] after:w-full after:content-[''] data-ending-style:opacity-0 data-expanded:[transform:translateX(var(--toast-swipe-movement-x))_translateY(calc(var(--offset-y)))] data-limited:opacity-0 data-starting-style:[transform:translateX(calc(100%+2rem))] [&[data-ending-style]:not([data-limited]):not([data-swipe-direction])]:[transform:translateX(calc(100%+2rem))] data-ending-style:data-[swipe-direction=down]:[transform:translateY(calc(var(--toast-swipe-movement-y)+150%))] data-expanded:data-ending-style:data-[swipe-direction=down]:[transform:translateY(calc(var(--toast-swipe-movement-y)+150%))] data-ending-style:data-[swipe-direction=left]:[transform:translateX(calc(var(--toast-swipe-movement-x)-150%))_translateY(var(--offset-y))] data-expanded:data-ending-style:data-[swipe-direction=left]:[transform:translateX(calc(var(--toast-swipe-movement-x)-150%))_translateY(var(--offset-y))] data-ending-style:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+150%))_translateY(var(--offset-y))] data-expanded:data-ending-style:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+150%))_translateY(var(--offset-y))] data-ending-style:data-[swipe-direction=up]:[transform:translateY(calc(var(--toast-swipe-movement-y)-150%))] data-expanded:data-ending-style:data-[swipe-direction=up]:[transform:translateY(calc(var(--toast-swipe-movement-y)-150%))] h-[var(--height)] data-expanded:h-[var(--toast-height)] [transition:transform_0.5s_cubic-bezier(0.22,1,0.36,1),opacity_0.5s,height_0.15s] rounded-lg border border-line bg-paper text-ink shadow-lg"

function ToastList() {
  const { toasts } = Toast.useToastManager()
  return toasts.map((item) => {
    const tone = TONE[(item.type as ToastType | undefined) ?? 'info'] ?? TONE.info
    return (
      <Toast.Root key={item.id} toast={item} swipeDirection={['up', 'right']} className={ROOT}>
        <Toast.Content className="flex items-start gap-3 overflow-hidden p-4 transition-opacity duration-[250ms] data-behind:opacity-0 data-expanded:opacity-100">
          <span
            aria-hidden="true"
            className={`grid size-7 shrink-0 place-items-center rounded-full font-display text-body font-bold ${tone.className}`}
          >
            {tone.mark}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 pt-0.5">
            <Toast.Title className="text-body font-semibold" />
            <Toast.Description className="text-body-sm text-muted" />
          </div>
          {item.actionProps && (
            <Toast.Action className="h-8 shrink-0 rounded-lg border border-line px-3 text-body-sm font-semibold hover:bg-subtle" />
          )}
          <Toast.Close
            aria-label="Tutup"
            title="Tutup"
            className="grid size-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-ink"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="size-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </Toast.Close>
        </Toast.Content>
      </Toast.Root>
    )
  })
}

/** shadcn's <Toaster />: render once, near the root of the app. */
export function Toaster() {
  return (
    <Toast.Provider toastManager={manager} limit={4}>
      <Toast.Portal>
        <Toast.Viewport className="fixed top-4 right-4 bottom-auto z-[60] w-[calc(100vw-2rem)] sm:top-[3.9375rem] sm:right-8 sm:w-[26rem]">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  )
}
