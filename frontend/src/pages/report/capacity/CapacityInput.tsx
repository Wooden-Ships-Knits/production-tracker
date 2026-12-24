import { useState } from 'react'
import { capacityApi, readApi } from '../../../lib/api.ts'
import ExportButton from '../../../components/ExportButton.tsx'
import { panel, panelHeader, panelTitle } from '../../../components/panel.ts'
import { Loading } from '../../../components/ui/loading.tsx'
import { toast } from '../../../components/ui/toast-manager.ts'
import { CapacitySheet, DataHr, ExtraTables } from './CapacitySheet.tsx'
import { CapacityTotals, DivisorsCard, MinutesImport, OtherLines } from './CapacityResult.tsx'
import { ofLine, shortDay } from './capacityColumns.ts'
import type { CapacityDayState } from './useCapacityDay.ts'
import WorkerSheet from './WorkerSheet.tsx'

interface Props {
  /** "hari ini" or the day, as in the title of the list under it. */
  dayText: string
  /** The day is today (Detail operator: "Masih bekerja" rather than "Tanpa scan PULANG"). */
  today: boolean
  day: string
  /** Only this line's row: a line leader's own line, or the page's Line filter. */
  line?: string
  /** The line is the logged-in leader's own, so its name is not repeated above the cells. */
  ownLine: boolean
  /** The day's sheet (`useCapacityDay`), loaded by the page, whose Line filter lists its lines. */
  capacity: CapacityDayState
  /** Admin and the warehouse account: also what was Laporan Line, the day's Actual / Kapasitas / Variance,
   * and Data HR. */
  full: boolean
  /** Admin: also Upload Data HR, the divisors per line and the MINUTE PRODUCE import. */
  isAdmin: boolean
}

/** Kapasitas line (`CapacityLinePage`, in the sidebar since the user's 2026-12-22 ask; a tab of the Kanban
 * page from 2026-12-14): the yellow cells of the sheet Menu and its four extra groups are typed in here,
 * every line by an admin or the warehouse account, their own line by a line leader. Laporan Line joined it
 * on 2026-12-14 ("gabungin aja di kanban"): for admin and the warehouse account the day's totals above,
 * Data HR and (admin) divisors and MINUTE PRODUCE below (QC samples' card removed, the user, 2026-12-23).
 * Day and line are the page's filters. Every cell is saved when it is left, so there is no Simpan. */
export default function CapacityInput({ dayText, today, day, line, ownLine, capacity, full, isAdmin }: Props) {
  const { data, problem, saved, load } = capacity
  const [copying, setCopying] = useState(false)
  // Detail operator (the user, 2026-12-21), from its button in the header (no link on Tidak full time).
  const [detail, setDetail] = useState(false)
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
    <>
      {full && data && ready && known && <CapacityTotals data={data} line={line} />}
      <section aria-labelledby="capacity-title" className={`${panel} shrink-0`}>
        <header className={panelHeader}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 id="capacity-title" className={panelTitle}>
              Kapasitas line {dayText}
            </h2>
            <p className="text-body-sm text-muted">Setiap sel langsung tersimpan saat pindah sel.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!ready || !known}
              onClick={(e) => {
                e.currentTarget.blur()
                setDetail(true)
              }}
              className="inline-flex h-10 items-center rounded-lg border border-line bg-paper px-4 text-body font-semibold shadow-sm enabled:hover:bg-subtle disabled:opacity-50"
            >
              Detail operator
            </button>
            {/* The day's workbook as on the OutputFinal file: sheets Menu, Manpower and Data HR, left of Salin. */}
            <ExportButton disabled={!ready} download={() => readApi.capacityExcel(day, day)} />
            <button
              type="button"
              disabled={copying || !ready || !known}
              onClick={() => void copyPrevious()}
              className="inline-flex h-10 items-center rounded-lg border border-blue bg-paper px-4 text-body font-semibold text-blue shadow-sm enabled:hover:bg-blue-soft disabled:opacity-50"
            >
              {copying ? 'Menyalin…' : 'Salin dari hari sebelumnya'}
            </button>
          </div>
        </header>
        {problem && (
          <p role="alert" className="bg-red-soft px-5 py-3 font-semibold text-red">
            {problem}
          </p>
        )}
        {!data && !problem && <Loading text="Memuat kapasitas…" className="px-5 py-4" />}
        {data && !known && <p className="px-5 py-4 text-muted">Line {line} tidak ada di daftar kapasitas line.</p>}
        {data && known && (
          <div inert={!ready} className={ready ? '' : 'opacity-60'}>
            {/* A new table per day and line: an open cell or a failed save belongs to the row it was typed on. */}
            <CapacitySheet key={`${data.date}|${line ?? ''}`} data={data} line={line} ownLine={ownLine} edit={saved} />
            <ExtraTables
              key={`extra|${data.date}|${line ?? ''}`}
              data={data}
              line={line}
              ownLine={ownLine}
              edit={saved}
              inPanel
            />
          </div>
        )}
      </section>
      {detail && data && (
        <WorkerSheet
          day={day}
          dayText={dayText}
          today={today}
          line={line}
          version={data.as_of}
          edit={saved}
          onClose={() => setDetail(false)}
        />
      )}
      {full && data && ready && (
        <>
          <OtherLines data={data} />
          <DataHr data={data} edit={saved} upload={isAdmin} />
          {isAdmin && <DivisorsCard data={data} saved={saved} />}
          {isAdmin && <MinutesImport onImported={() => void load()} />}
        </>
      )}
    </>
  )
}
