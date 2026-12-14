import { useState } from 'react'
import { capacityApi, readApi } from '../../lib/api.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { panel, panelHeader, panelTitle } from '../../components/panel.ts'
import { Loading } from '../../components/ui/loading.tsx'
import { toast } from '../../components/ui/toast-manager.ts'
import { CapacitySheet, ExtraTables } from '../report/capacity/CapacitySheet.tsx'
import { ofLine, shortDay } from '../report/capacity/capacityColumns.ts'
import { useCapacityDay } from '../report/capacity/useCapacityDay.ts'

interface Props {
  /** "hari ini" or the day, as in the title of the list under it. */
  dayText: string
  day: string
  /** Only this line's row: a line leader's own line, or the page's Line filter. */
  line?: string
  /** The line is the logged-in leader's own, so its name is not repeated above the cells. */
  ownLine: boolean
  /** Moves on every change of the stream, so the sheet loads again. */
  tick: number
  open: boolean
  /** Sembunyikan / Isi kapasitas line; without it (its own tab on the Kanban page) there is no fold. */
  onToggle?: () => void
}

/** Kapasitas line on the Kanban page, above the day's jobs (the user, 2026-12-14; it was a pop-up
 * first): the yellow cells are typed in here, every line by an admin or the warehouse account, their
 * own line by a line leader, the sheet Menu and under it its four extra groups. Day and line are the page's filters. Every cell is saved when it is left, so
 * there is no Simpan. Only the sheet Menu: Data HR and QC samples are typed in on /kapasitas-line,
 * which also shows the result. */
export default function CapacityInput({ dayText, day, line, ownLine, tick, open, onToggle }: Props) {
  const { data, problem, saved } = useCapacityDay({ date: day, tick })
  const [copying, setCopying] = useState(false)
  // The day before stays on screen, dimmed and not to be typed in, until the chosen one is loaded.
  const ready = data?.date === day
  const known = data !== null && ofLine(data.rows, line).length > 0

  async function copyPrevious() {
    setCopying(true)
    try {
      const request = capacityApi.copyPrevious(day)
      await saved(request.then((res) => res.day))
      const { copied } = await request
      toast.add(
        copied.length
          ? {
              title: `Manpower ${copied.length} line disalin`,
              description: copied.map((c) => `${c.line} dari ${shortDay(c.from)}`).join(', '),
              type: 'success',
            }
          : { title: 'Tidak ada yang disalin', description: 'Sudah diisi, atau belum ada hari sebelumnya.' },
      )
    } catch (e) {
      toast.add({ title: 'Gagal menyalin', description: e instanceof Error ? e.message : undefined, type: 'error' })
    } finally {
      setCopying(false)
    }
  }

  return (
    <section aria-labelledby="capacity-title" className={`${panel} shrink-0`}>
      <header className={`${panelHeader} transition-colors duration-300 ${open ? '' : 'border-b-transparent'}`}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="capacity-title" className={panelTitle}>
            Kapasitas line {dayText}
          </h2>
          {open && <p className="animate-[backdrop-in_240ms_ease-out] text-body-sm text-muted">Setiap sel langsung tersimpan saat pindah sel.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {open && (
            // The day's workbook as on the OutputFinal file: sheets Menu, Manpower and Data HR, left of Salin
            // (the user, 2026-12-14; it was on /kapasitas-line).
            <div className="animate-[backdrop-in_240ms_ease-out]">
              <ExportButton disabled={!ready} download={() => readApi.capacityExcel(day, day)} />
            </div>
          )}
          {open && (
            <button
              type="button"
              disabled={copying || !ready || !known}
              onClick={() => void copyPrevious()}
              className="inline-flex h-10 animate-[backdrop-in_240ms_ease-out] items-center rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm enabled:hover:bg-blue-soft disabled:opacity-50"
            >
              {copying ? 'Menyalin…' : 'Salin dari hari sebelumnya'}
            </button>
          )}
          {onToggle && <button
            type="button"
            aria-expanded={open}
            aria-controls="capacity-body"
            onClick={onToggle}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-paper px-4 text-body font-semibold text-ink shadow-sm hover:bg-subtle"
          >
            {open ? 'Sembunyikan' : 'Isi kapasitas line'}
            <span aria-hidden="true" className={`transition-transform duration-300 ${open ? 'rotate-180' : ''}`}>
              ▾
            </span>
          </button>}
        </div>
      </header>
      {/* Folds up and down (the user, 2026-12-14): the row goes between its content's height and 0. The
          content stays mounted, so inert keeps a folded cell out of reach of Tab and the screen reader. */}
      <div
        id="capacity-body"
        inert={!open}
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] ${
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="min-h-0 min-w-0 overflow-hidden">
          {problem && (
            <p role="alert" className="bg-red-soft px-5 py-3 font-semibold text-red">
              {problem}
            </p>
          )}
          {!data && !problem && <Loading text="Memuat kapasitas…" className="px-5 py-4" />}
          {data && !known && (
            <p className="px-5 py-4 text-muted">Line {line} tidak ada di daftar kapasitas line.</p>
          )}
          {data && known && (
            <div inert={!ready} className={ready ? '' : 'opacity-60'}>
              {/* A new table per day and line: an open cell or a failed save belongs to the row it was typed on. */}
              <CapacitySheet
                key={`${data.date}|${line ?? ''}`}
                data={data}
                line={line}
                ownLine={ownLine}
                edit={saved}
              />
              <ExtraTables key={`extra|${data.date}|${line ?? ''}`} data={data} line={line} ownLine={ownLine} edit={saved} inPanel />
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
