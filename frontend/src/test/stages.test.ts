import { describe, expect, it } from 'vitest'
import type { JobStage, PartDetail, StepProgress } from '../lib/api.ts'
import { partLines, partLineText, stageChoices, stagePills, stagesText } from '../lib/stages.ts'

const stage = (key: string, kind: JobStage['kind'], label: string, rank: number, pcs: number): JobStage => ({
  key,
  kind,
  label,
  rank,
  pcs,
})
const STAGES = [
  stage('to_st5', 'to_st5', 'Menunggu ST5', 13, 1),
  stage('queue:LINKING', 'queue', 'Antri linking', 5, 3),
  stage('work:KNIT', 'work', 'Sedang rajut', 2, 2),
]

// Where a job's pieces are (app/stages.py; the user, 2026-12-23): the Produk box of /scan and /st5, Status
// Barang, a job's Detail, /st5's held receipts, Pengaturan › Produk.
describe('where a job is', () => {
  it('lists the places as the server sends them, the furthest first', () => {
    const pills = stagePills(STAGES)
    expect(pills.map((p) => `${p.label} ${p.pcs}`)).toEqual(['Menunggu ST5 1', 'Antri linking 3', 'Sedang rajut 2'])
    expect(pills.some((p) => p.current)).toBe(false)
  })

  it('outlines the queue and the work of the scanned process (/scan)', () => {
    expect(stagePills(STAGES, { process: 'LINKING' }).filter((p) => p.current).map((p) => p.key)).toEqual([
      'queue:LINKING',
    ])
    expect(stagePills(STAGES, { process: 'KNIT' }).filter((p) => p.current).map((p) => p.key)).toEqual(['work:KNIT'])
  })

  it('adds what ST5 received when asked, with a tick once nothing is left on the line', () => {
    expect(stagePills(STAGES).map((p) => p.key)).not.toContain('received')
    expect(stagePills(STAGES, { received: 2 }).at(-1)).toMatchObject({ key: 'received', label: 'Diterima ST5', pcs: 2 })
    expect(stagePills([], { received: 5 })).toEqual([
      { key: 'received', kind: 'received', label: '✓ Diterima ST5', pcs: 5, current: false },
    ])
    expect(stagePills([], { received: 0 })).toEqual([])
  })

  it('shows nothing for an answer saved before the stages', () => {
    expect(stagePills(undefined, { received: 3 })).toEqual([])
  })

  it('reads as one line of text for lists and Export, and as filter choices without the pieces', () => {
    const pills = stagePills(STAGES, { received: 1200 })
    expect(stagesText(pills)).toBe('Menunggu ST5 1, Antri linking 3, Sedang rajut 2, Diterima ST5 1.200')
    expect(stagesText(stagePills([], { received: 4 }))).toBe('Diterima ST5 4')
    expect(stageChoices(pills)).toEqual(['Menunggu ST5', 'Antri linking', 'Sedang rajut', 'Diterima ST5'])
  })
})

const step = (code: string, by_part: PartDetail[]): StepProgress => ({
  process_code: code,
  label: code,
  seq: 1,
  is_optional: false,
  started_qty: 0,
  finished_qty: 0,
  reached_qty: 0,
  done_qty: 0,
  by_part,
})
const part = (name: string, done: number): PartDetail => ({
  part: name,
  started_qty: done,
  finished_qty: done,
  reached_qty: done,
  done_qty: done,
})
const STEPS = [step('KNIT', [part('Badan depan', 6), part('Badan belakang', 2), part('Lengan', 0)]), step('LINKING', [])]

// How far each part is, under the pills of /scan (the user, 2026-12-25: "status barcode baru yaitu knit badan
// belakang, badan depan dll").
describe('the parts of a step being worked on', () => {
  it('gives a line per step with a work place and parts', () => {
    expect(partLines(STAGES, STEPS, 6).map(partLineText)).toEqual([
      'Sedang rajut · Badan depan 6/6 ✓ · Badan belakang 2/6 · Lengan 0/6',
    ])
  })

  it('none for a step only queued, a step without parts, or no stages', () => {
    expect(partLines([stage('queue:KNIT', 'queue', 'Antri rajut', 1, 6)], STEPS, 6)).toEqual([])
    expect(partLines([stage('work:LINKING', 'work', 'Sedang linking', 5, 3)], STEPS, 6)).toEqual([])
    expect(partLines(undefined, STEPS, 6)).toEqual([])
  })

  it('outlines the part of the scanned card, and names a card without part', () => {
    const current = (lines: ReturnType<typeof partLines>) => (lines[0]?.parts ?? []).filter((p) => p.current).map((p) => p.name)
    expect(current(partLines(STAGES, STEPS, 6, { process: 'KNIT', part: 'Lengan' }))).toEqual(['Lengan'])
    expect(current(partLines(STAGES, STEPS, 6, { process: 'LINKING', part: 'Lengan' }))).toEqual([])
    const whole = partLines(STAGES, [step('KNIT', [part('Badan depan', 1), part('', 2)])], 6, { process: 'KNIT' })
    expect(current(whole)).toEqual(['Tanpa bagian'])
  })

  // The user, 2026-12-25: "kasih informasi kalau itu diedit scannya".
  it('marks a part whose scan was edited, with the reason', () => {
    const lines = partLines(STAGES, [step('KNIT', [{ ...part('Badan depan', 6), edited: 'Qty salah' }, part('Lengan', 1)])], 6)
    expect(lines[0]?.parts.map((p) => p.edited)).toEqual(['Qty salah', null])
    expect(lines.map(partLineText)).toEqual(['Sedang rajut · Badan depan 6/6 ✓ ✎ diedit · Lengan 1/6'])
  })
})
