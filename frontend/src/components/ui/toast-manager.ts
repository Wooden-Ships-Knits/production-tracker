import { Toast } from '@base-ui/react/toast'

// The toast manager of the shared <Toaster /> (toast.tsx). Kept apart from the component so the
// component file only exports components (React fast refresh). Usage, as in shadcn:
// toast.add({ title, description, type }) from anywhere, also outside React.

export type ToastType = 'success' | 'info' | 'warning' | 'error'

/** How long a toast stays when the caller gives no timeout: errors stay longer, to be read. */
export const TOAST_TIMEOUT: Record<ToastType, number> = {
  success: 4000,
  info: 4000,
  warning: 6000,
  error: 8000,
}

export const manager = Toast.createToastManager()

type AddOptions = Parameters<typeof manager.add>[0] & { type?: ToastType }

/** shadcn's `toast`: add, close, update and promise, with a timeout per type by default. */
export const toast = {
  ...manager,
  add(options: AddOptions): string {
    const type = options.type ?? 'info'
    return manager.add({
      ...options,
      type,
      timeout: options.timeout ?? TOAST_TIMEOUT[type],
      // Errors are announced at once by screen readers; the rest politely.
      priority: options.priority ?? (type === 'error' ? 'high' : 'low'),
    })
  },
}
