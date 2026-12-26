import { Fragment, useEffect, useEffectEvent, useState } from 'react'
import ExportButton from '../../components/ExportButton.tsx'
import { panel, panelBody, panelHeader, panelThead, panelTitle } from '../../components/panel.ts'
import { usePagination } from '../../components/usePagination.tsx'
import { yarnApi, type YarnJobYarn, type YarnPrepRow, type YarnPrepYarns } from '../../lib/api.ts'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { hhmm, num, shortSo } from '../../lib/format.ts'
import { grams } from '../../lib/yarn.ts'
import { paleOf, textOn, yarnLook } from '../../lib/yarnColor.ts'
import { GROUP, groupOf, listedAs, NO_LIST, readyTotal, readyYarns, stateText, type PrepRow } from '../../lib/yarnPrep.ts'
import { StockText } from '../scan/ShipInfo.tsx'
import { FilterSummary } from '../scan/ColumnFilter.tsx'
import { useColumnFilters, type FilterColumn } from '../scan/useColumnFilters.tsx'
import { failText, listDate, right, rowButton, targetDay, td, th } from './yarnText.ts'

const readyText = (r: Pick<YarnPrepRow, 'ready'>) => (r.ready ? `${listDate(r.ready.at)} ${hhmm(r.ready.at)}` : '–')
const byNumber = (n: number) => String(n).padStart(9, '0')

/** Status and Disiapkan filter and sort a held row as it was listed, so it stays in its place (`lib/yarnPrep.ts`). */
const COLUMNS: FilterColumn<PrepRow>[] = [
  { key: 'day', label: 'HARI', value: (r) => targetDay(r.target_date), sortBy: (r) => r.target_date ?? '' },
  { key: 'so', label: 'SO', value: (r) => shortSo(r.so_number) ?? '–' },
  { key: 'style', label: 'Style', value: (r) => r.style ?? '–' },
  { key: 'color', label: 'Warna', value: (r) => r.color ?? '–' },
  { key: 'size', label: 'Size', value: (r) => r.size ?? '–' },
  { key: 'qty', label: 'Qty', value: (r) => num(r.qty), sortBy: (r) => byNumber(r.qty) },
  { key: 'line', label: 'Line', value: (r) => r.line ?? '–' },
  { key: 'stock', label: 'Stock?', value: (r) => r.stock ?? '–' },
  { key: 'state', label: 'Status', value: (r) => stateText(listedAs(r).state), choices: (r) => [stateText(r.state), stateText(listedAs(r).state)] },
  {
    key: 'ready',
    label: 'Disiapkan',
    value: (r) => readyText(listedAs(r)),
    choices: (r) => [readyText(r), readyText(listedAs(r))],
    sortBy: (r) => listedAs(r).ready?.at ?? '',
  },
]

const prepSheet = (rows: YarnPrepRow[]) =>
  sheet<YarnPrepRow>(
    'Persiapan Benang',
    [
      { header: 'HARI', value: (r) => r.target_date },
      { header: 'SO', value: (r) => r.so_number },
      { header: 'Barcode', value: (r) => r.barcode },
      { header: 'Style', value: (r) => r.style },
      { header: 'Warna', value: (r) => r.color },
      { header: 'Size', value: (r) => r.size },
      { header: 'Qty (pcs)', value: (r) => r.qty, kind: 'number' },
      { header: 'Line', value: (r) => r.line },
      { header: 'Stock?', value: (r) => r.stock || '-' }, // never an empty cell (the user, 2026-12-26)
      { header: 'Status', value: (r) => stateText(r.state) },
      { header: 'Benang', value: (r) => (r.ready ? readyYarns(r.ready) : null) },
      { header: 'Permintaan siap (g)', value: (r) => (r.ready ? readyTotal(r.ready) : null), kind: 'number' },
      { header: 'Waktu siap', value: (r) => r.ready?.at ?? null, kind: 'datetime' },
      { header: 'Ditandai', value: (r) => r.ready?.actor ?? null },
      { header: 'Diberikan (g)', value: (r) => r.received_g || null, kind: 'number' },
      { header: 'Terakhir diberikan', value: (r) => r.received_at, kind: 'datetime' },
    ],
    rows,
  )

/** The buttons' column stays in view while the table scrolls sideways. */
const actions = 'sticky right-0 shadow-[-1px_0_0_var(--color-line)]'
/** A cell of the table, which a phone does not have. */
const cell = `${td} max-sm:hidden`
/** A prepared item is green, its yarns too (the user, 2026-12-25): solid, the buttons' column covers what scrolls under it. */
const greenRow = 'bg-[color-mix(in_srgb,var(--color-kale)_10%,var(--color-paper))]'
/** One that may take two lines, only while the table does not fit: a laptop with the sidebar opened. */
const wrapCell = 'px-2.5 py-2 max-sm:hidden'

/** The yarns of the rows on screen, by barcode, read together: again when another page shows and whenever the list was
 * read again (`all`), so what was given meanwhile follows. A read that fails keeps what is on screen. */
function useYarns(rows: YarnPrepRow[], all: YarnPrepRow[]) {
  const [yarns, setYarns] = useState<Record<string, YarnPrepYarns>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [again, setAgain] = useState(0)
  const codes = rows.map((r) => r.barcode).join('\n')
  useEffect(() => {
    if (!codes) return
    let live = true
    yarnApi
      .prepYarns(codes.split('\n'))
      .then((found) => {
        if (!live) return
        setYarns((before) => ({ ...before, ...Object.fromEntries(found.map((y) => [y.barcode, y])) }))
        setProblem(null)
      })
      .catch((e: unknown) => live && setProblem(failText(e)))
    return () => {
      live = false
    }
  }, [codes, all, again])
  return { yarns, problem, retry: () => setAgain((n) => n + 1) }
}

/** A yarn's one number: what is still to be prepared, "dari" the whole need once part was given, ✓ and what was given
 * once it is complete. */
function Amount({ yarn: y }: { yarn: YarnJobYarn }) {
  if (y.left_g === null) return <>{y.received_g > 0 ? `${grams(y.received_g)} diberikan` : '–'}</>
  if (y.left_g === 0)
    return (
      <span>
        ✓ <span className="sr-only">sudah diberikan </span>
        {grams(y.received_g)}
      </span>
    )
  return (
    <>
      <b className="font-bold">{grams(y.left_g)}</b>
      {y.received_g > 0 && y.estimate_g !== null && <span> dari {grams(y.estimate_g)}</span>}
    </>
  )
}

/** The three numbers behind it, on hover. */
const amounts = (y: YarnJobYarn) =>
  [
    y.estimate_g !== null && `Permintaan ${grams(y.estimate_g)}`,
    `sudah diberikan ${grams(y.received_g)}`,
    y.left_g !== null && `perlu disiapkan ${grams(y.left_g)}`,
  ]
    .filter(Boolean)
    .join(', ')

/** One yarn: the whole box in the yarn's colour, the colour's name bold and a step larger (the user, 2026-12-25). Given
 * already is a pale tint with ✓. A colour the list does not have (`lib/yarnColor.ts`) is a dashed box, so it is not
 * taken for a white yarn. */
function YarnBox({ yarn: y }: { yarn: YarnJobYarn }) {
  const { before, color, after, hex } = yarnLook(y.yarn)
  const given = y.left_g === 0
  const fill = hex && (given ? paleOf(hex) : hex)
  return (
    <li
      title={`${amounts(y)}${hex ? '' : '. Warnanya belum ada di daftar warna'}`}
      style={fill ? { backgroundColor: fill, color: textOn(fill) } : undefined}
      className={`flex w-76 max-w-full items-baseline justify-between gap-3 rounded-lg border px-2.5 py-1 max-sm:w-full ${given ? 'border-line-strong' : 'border-muted'} ${hex ? '' : 'border-dashed bg-paper'}`}
    >
      <span className="min-w-0 break-words">
        {before}
        <span className={`text-body-lg ${given ? '' : 'font-bold'}`}>{color}</span>
        {after}
      </span>
      <span className="shrink-0 whitespace-nowrap tabular-nums">
        <Amount yarn={y} />
      </span>
    </li>
  )
}

/** The item's yarns, one small box each, side by side (one under the other on a phone), without a label in front (the
 * user, 2026-12-25). */
function Yarns({ job, failed }: { job: YarnPrepYarns | undefined; failed: boolean }) {
  if (!job) return <p className="py-1 text-muted">{failed ? 'Benangnya belum terbaca.' : 'Memuat benang…'}</p>
  return (
    <div className="grid grid-cols-1 gap-2">
      {job.yarns.length > 0 && (
        <ul aria-label="Benang yang perlu disiapkan" className="flex flex-wrap gap-2">
          {job.yarns.map((y) => (
            <YarnBox key={y.yarn} yarn={y} />
          ))}
        </ul>
      )}
      {job.problem ? (
        // Bold, without a "!" in front (the user, 2026-12-26).
        <p className="font-bold text-sun-ink">{job.problem}. Gramnya diisi di Penerimaan Benang saat diberikan.</p>
      ) : (
        job.yarns.length === 0 && <p className="text-muted">{NO_LIST}.</p>
      )}
    </div>
  )
}

/** The kanban items whose yarn is to be prepared (HARI in the period), one row each, first due first, and every one
 * waiting for its line whenever it is due. The yarns and grams stand under every row (the user, 2026-12-25), the arrow
 * folds a row's away; the button marks the item ready or takes the mark back. */
export default function PrepList({
  rows: all,
  title,
  period,
  loading,
  busy,
  onToggle,
  onFilter,
}: {
  rows: PrepRow[]
  /** "Kanban", or the state chosen above. */
  title: string
  period: string
  loading: boolean
  /** The item whose mark is being saved. */
  busy: string | null
  onToggle: (row: YarnPrepRow) => void
  /** Another column filter or sort: every row takes its place again. */
  onFilter: () => void
}) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set())
  const { rows, title: column, filtered, sorted, clear, key } = useColumnFilters(all, COLUMNS)
  const paged = usePagination(rows, `${period}|${title}|${key}`, 'kanban')
  const { yarns, problem, retry } = useYarns(paged.rows, all)
  const placeAgain = useEffectEvent(onFilter)
  useEffect(() => placeAgain(), [key])
  const fold = (barcode: string) =>
    setFolded((before) => {
      const next = new Set(before)
      if (!next.delete(barcode)) next.add(barcode)
      return next
    })
  return (
    <section aria-labelledby="prep-rows-title" className={`${panel} sm:flex sm:min-h-80 sm:flex-1 sm:flex-col`}>
      <header className={panelHeader}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 id="prep-rows-title" className={panelTitle}>
            {title}
          </h2>
          <FilterSummary shown={rows.length} total={all.length} unit="kanban" filtered={filtered} sorted={sorted} onClear={clear} />
        </div>
        <ExportButton
          fileName={excelFileName(['Persiapan Benang', title, period], factoryToday())}
          sheets={() => [prepSheet(rows)]}
          disabled={rows.length === 0}
        />
      </header>
      {all.length === 0 ? (
        <p className={`${panelBody} text-body-lg text-muted`}>{loading ? 'Memuat kanban…' : 'Tidak ada kanban di pilihan ini.'}</p>
      ) : (
        <>
          {problem && (
            <p role="alert" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-red-soft px-5 py-2 font-semibold text-red">
              ✕ Daftar benang belum terbaca: {problem}
              <button type="button" className={rowButton} onClick={retry}>
                Coba lagi
              </button>
            </p>
          )}
          <div ref={paged.top} className={`scroll-mt-32 overflow-x-auto transition-opacity sm:min-h-0 sm:flex-1 sm:overflow-y-auto ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full border-collapse text-body max-sm:block">
              <thead className={`${panelThead} max-sm:block sm:sticky sm:top-0 sm:z-10`}>
                {/* On a phone, where the rows are cards, one line of titles that slides sideways: the filters stay. */}
                <tr className="max-sm:flex max-sm:overflow-x-auto">
                  <th className={`${th} max-sm:hidden`} aria-label="Benang" />
                  <th className={th}>{column('day', 'HARI')}</th>
                  <th className={th}>{column('so', 'SO')}</th>
                  <th className={th}>{column('style', 'Style')}</th>
                  <th className={th}>{column('color', 'Warna')}</th>
                  <th className={th}>{column('size', 'Size')}</th>
                  <th className={`${th} text-right`}>{column('qty', 'Qty')}</th>
                  <th className={th}>{column('line', 'Line')}</th>
                  <th className={th}>{column('stock', 'Stock?')}</th>
                  <th className={th}>{column('state', 'Status')}</th>
                  <th className={th}>{column('ready', 'Disiapkan')}</th>
                  {/* No title on screen (the user, 2026-12-25), its name stays for a screen reader. */}
                  <th className={`${th} ${actions} bg-snow max-sm:hidden`} aria-label="Aksi" />
                </tr>
              </thead>
              <tbody className="max-sm:block">
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={12} className={`${td} text-muted`}>
                      Tidak ada kanban yang cocok dengan filter.
                    </td>
                  </tr>
                )}
                {paged.rows.map((r) => {
                  const { label, glyph, look } = GROUP[groupOf(r.state)]
                  const open = !folded.has(r.barcode)
                  const ground = `transition-colors duration-300 ${r.state === 'ready' ? greenRow : 'bg-paper'}`
                  const name = [r.style, r.color, r.size].filter(Boolean).join(' ') || r.barcode
                  const arrow = (
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`Benang ${name}`}
                      title={open ? 'Sembunyikan benangnya' : 'Lihat benang dan gramnya'}
                      className="grid size-9 place-items-center rounded-lg text-blue hover:bg-blue-soft"
                      onClick={(e) => {
                        e.currentTarget.blur()
                        fold(r.barcode)
                      }}
                    >
                      <svg
                        viewBox="0 0 16 16"
                        aria-hidden="true"
                        className={`size-4 transition-transform duration-300 ${open ? '' : '-rotate-90'}`}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="m4 6 4 4 4-4" />
                      </svg>
                    </button>
                  )
                  const state = (
                    <>
                      <span className="mr-1.5 whitespace-nowrap">
                        {glyph} {label}
                      </span>
                      {r.state === 'partial' && (
                        <span
                          className="inline-block whitespace-nowrap rounded-full bg-sun-soft px-2 py-0.5 text-body-sm font-semibold text-sun-ink"
                          title="Sebagian benangnya sudah diberikan"
                        >
                          ! Sisa
                        </span>
                      )}
                    </>
                  )
                  const mark = r.state !== 'taken' && (
                    <button
                      type="button"
                      aria-label={`${r.ready ? 'Batalkan tanda' : 'Tandai siap'}: ${name}`}
                      disabled={busy !== null}
                      className={
                        r.ready
                          ? `${rowButton} w-32 max-sm:h-11 max-sm:w-full disabled:opacity-50`
                          : // The look of Export Excel above it (the user, 2026-12-25), at a row's height.
                            'h-9 w-32 max-sm:h-11 max-sm:w-full rounded-lg border border-blue bg-paper px-3 text-body font-semibold text-blue shadow-sm enabled:hover:bg-blue-soft disabled:cursor-not-allowed disabled:opacity-50'
                      }
                      onClick={(e) => {
                        e.currentTarget.blur()
                        onToggle(r)
                      }}
                    >
                      {busy === r.barcode ? 'Menyimpan…' : r.ready ? 'Batalkan tanda' : 'Tandai siap'}
                    </button>
                  )
                  return (
                    <Fragment key={r.barcode}>
                      <tr className={`border-t border-line max-sm:block ${ground}`}>
                        {/* On a phone the row is a card, so the item and its button are on screen together. */}
                        <td className="block px-5 py-3 sm:hidden">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="font-semibold">{[r.style, r.color].filter(Boolean).join(' · ') || r.barcode}</p>
                              <p className={r.state === 'ready' ? 'text-ink/75' : 'text-muted'}>
                                {[`SO ${shortSo(r.so_number) ?? '–'}`, r.size, `${num(r.qty)} pcs`, r.line ? `Line ${r.line}` : 'Belum ada line'].filter(Boolean).join(' · ')}
                              </p>
                              <p className={r.state === 'ready' ? 'text-ink/75' : 'text-muted'}>
                                {targetDay(r.target_date)}
                                {r.stock && (
                                  <>
                                    {' · '}
                                    <StockText stock={r.stock} />
                                  </>
                                )}
                              </p>
                            </div>
                            {arrow}
                          </div>
                          <p className={`mt-1.5 ${look}`}>{state}</p>
                          {r.ready && (
                            <p className="text-ink/75">
                              {readyText(r)} · {r.ready.actor}
                            </p>
                          )}
                          {mark && <div className="mt-2.5">{mark}</div>}
                        </td>
                        <td className="py-2 pl-2.5 max-sm:hidden">
                          {arrow}
                        </td>
                        <td className={`${cell} tabular-nums`}>{targetDay(r.target_date)}</td>
                        <td className={`${cell} tabular-nums`} title={r.so_number ?? undefined}>
                          {shortSo(r.so_number) ?? '–'}
                        </td>
                        <td className={wrapCell}>{r.style ?? '–'}</td>
                        <td className={wrapCell}>{r.color ?? '–'}</td>
                        <td className={cell}>{r.size ?? '–'}</td>
                        <td className={`${cell} ${right}`}>{num(r.qty)}</td>
                        <td className={cell}>{r.line ?? '–'}</td>
                        <td className={cell}>
                          <StockText stock={r.stock} />
                        </td>
                        <td className={`${wrapCell} ${look}`}>
                          {state}
                        </td>
                        <td className={wrapCell}>
                          {r.ready ? (
                            <>
                              <span className="whitespace-nowrap tabular-nums">{readyText(r)}</span>
                              <span className="block text-ink/75">{r.ready.actor}</span>
                            </>
                          ) : (
                            <span className="text-muted">–</span>
                          )}
                        </td>
                        <td className={`${cell} ${actions} ${ground}`}>
                          {mark || <span className="text-muted">–</span>}
                        </td>
                      </tr>
                      {/* Slides open and shut (the user, 2026-12-25), so the row stays on the page while it is folded. */}
                      <tr className={`max-sm:block ${ground}`} inert={!open}>
                        {/* The yarns start under Style; `w-0 min-w-full` keeps them from widening the columns. */}
                        <td colSpan={3} className="p-0 max-sm:hidden" />
                        <td colSpan={9} className="px-2.5 py-0 max-sm:block max-sm:px-5">
                          <div
                            className={`grid w-0 min-w-full transition-[grid-template-rows,opacity] duration-300 ease-in-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] opacity-0'}`}
                          >
                            <div className="min-h-0 overflow-hidden">
                              <div className="pb-3">
                                <Yarns job={yarns[r.barcode]} failed={problem !== null} />
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
          {paged.pager}
        </>
      )}
    </section>
  )
}
