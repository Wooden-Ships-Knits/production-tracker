export const num = (n: number) => n.toLocaleString('id-ID')

export const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export const hourLabel = (h: number) => String(h).padStart(2, '0')
