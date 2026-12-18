// Output per jam ST5's work time (settings work_start / work_breaks), typed on Pengaturan the way the
// factory writes it: "12:00-13:00, 18:00-18:30" (a dot or a colon, any dash).

const TIME = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/

/** "7.30" → "07:30"; null when it is not a time of day. */
export function timeOfDay(text: string): string | null {
  const m = TIME.exec(text.trim())
  return m ? `${m[1]!.padStart(2, '0')}:${m[2]}` : null
}

/** The breaks typed as text, or the reason they cannot be read. Empty text = no break. */
export function parseBreaks(text: string): { breaks: [string, string][] } | { error: string } {
  const breaks: [string, string][] = []
  for (const part of text.split(/[,;]/).map((p) => p.trim()).filter(Boolean)) {
    const [a, b, ...rest] = part.split(/\s*[-–—]\s*/)
    const start = timeOfDay(a ?? '')
    const end = timeOfDay(b ?? '')
    if (rest.length || !start || !end) return { error: `Istirahat "${part}" tidak terbaca: tulis seperti 12:00-13:00` }
    if (start >= end) return { error: `Istirahat ${start}-${end}: jam selesai harus setelah jam mulai` }
    breaks.push([start, end])
  }
  return { breaks }
}

export const breaksText = (breaks: [string, string][]) => breaks.map(([a, b]) => `${a}-${b}`).join(', ')
