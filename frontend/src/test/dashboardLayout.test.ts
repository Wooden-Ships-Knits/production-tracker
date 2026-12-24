import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LAYOUT,
  LAYOUT_KEY,
  changeCard,
  halvesOf,
  hiddenProcesses,
  moveCard,
  parseLayout,
  shownCards,
  showCard,
  spansOf,
  stepCard,
  storedLayout,
  switchProcess,
  type CardId,
  type CardPlace,
  type CardWidth,
} from '../pages/dashboard/layout.ts'

const place = (id: CardId, width: CardWidth, hidden = false): CardPlace => ({ id, width, hidden })
const ids = (layout: readonly CardPlace[]) => layout.map((c) => c.id)

// Atur tampilan of Dashboard line (the user, 2026-12-24: "buat jadi editable per part2nya").
describe('the kept layout', () => {
  it('is one key on the device', () => {
    expect(LAYOUT_KEY).toBe('pt.dashboard.tampilan')
  })

  it('opens on the design: the queues first, Rep sample and Belum lengkap hidden', () => {
    expect(ids(shownCards(DEFAULT_LAYOUT))).toEqual(['queue', 'lines', 'jobs', 'output', 'feed', 'stations'])
    expect(DEFAULT_LAYOUT.filter((c) => c.hidden).map((c) => c.id)).toEqual(['rep', 'partial'])
  })

  it('reads back what it stored', () => {
    const mine = changeCard(moveCard(DEFAULT_LAYOUT, 'stations', 'queue'), 'feed', { width: 'full' })
    expect(parseLayout(storedLayout(mine))).toEqual(mine)
  })

  it('stores nothing for the default, so a new default reaches this device', () => {
    expect(storedLayout(DEFAULT_LAYOUT)).toBeNull()
    expect(storedLayout(DEFAULT_LAYOUT.map((c) => ({ ...c })))).toBeNull()
  })

  it.each([null, '', 'x{', '{}', '"queue"', '[]'])('falls back to the default on %j', (raw) => {
    expect(parseLayout(raw)).toEqual(DEFAULT_LAYOUT)
  })

  it('drops a card it does not know or knows already, mends a width, and adds a new card at the end', () => {
    const raw = JSON.stringify([
      { id: 'feed', width: 'full', hidden: false },
      { id: 'gone', width: 'full', hidden: false },
      { id: 'feed', width: 'small', hidden: true },
      null,
      { id: 'rep', width: 'huge', hidden: false },
    ])
    const layout = parseLayout(raw)
    expect(layout.slice(0, 2)).toEqual([place('feed', 'full'), place('rep', 'wide')])
    expect(new Set(ids(layout))).toEqual(new Set(ids(DEFAULT_LAYOUT)))
    expect(layout).toHaveLength(DEFAULT_LAYOUT.length)
    expect(layout.find((c) => c.id === 'partial')?.hidden).toBe(true) // as the default has it
  })
})

describe('arranging', () => {
  it('drops a card in the place of another, both ways', () => {
    expect(ids(moveCard(DEFAULT_LAYOUT, 'jobs', 'queue')).slice(0, 3)).toEqual(['jobs', 'queue', 'lines'])
    expect(ids(moveCard(DEFAULT_LAYOUT, 'queue', 'jobs')).slice(0, 3)).toEqual(['lines', 'jobs', 'queue'])
    expect(moveCard(DEFAULT_LAYOUT, 'jobs', 'jobs')).toEqual(DEFAULT_LAYOUT)
  })

  it('steps past hidden cards with the arrow keys and stops at the ends', () => {
    const layout = [place('queue', 'full'), place('rep', 'wide', true), place('feed', 'small')]
    expect(ids(shownCards(stepCard(layout, 'feed', -1)))).toEqual(['feed', 'queue'])
    expect(stepCard(layout, 'queue', -1)).toEqual(layout)
    expect(stepCard(layout, 'feed', 1)).toEqual(layout)
  })

  it('shows a hidden card as the last one', () => {
    const layout = [place('rep', 'wide', true), place('queue', 'full'), place('partial', 'medium', true)]
    expect(ids(shownCards(showCard(layout, 'rep')))).toEqual(['queue', 'rep'])
  })
})

// "ngga semua proses itu digunakan untuk produksi, jadi perlu di adjust manual" (the user, 2026-12-24).
describe('the processes of Antrean per proses', () => {
  it('all show until one is switched off, and it can be switched on again', () => {
    expect(hiddenProcesses(DEFAULT_LAYOUT)).toEqual([])
    const off = switchProcess(switchProcess(DEFAULT_LAYOUT, 'STAMP'), 'EMBRO')
    expect(hiddenProcesses(off)).toEqual(['STAMP', 'EMBRO'])
    expect(hiddenProcesses(switchProcess(off, 'STAMP'))).toEqual(['EMBRO'])
    expect(ids(off)).toEqual(ids(DEFAULT_LAYOUT))
  })

  it('are kept on the device with the cards', () => {
    const off = switchProcess(DEFAULT_LAYOUT, 'STAMP')
    expect(hiddenProcesses(parseLayout(storedLayout(off)))).toEqual(['STAMP'])
    expect(storedLayout(switchProcess(off, 'STAMP'))).toBeNull() // the default again
  })

  it('stay as they are when the card is moved, widened or hidden and shown', () => {
    const off = switchProcess(DEFAULT_LAYOUT, 'STAMP')
    const hidden = changeCard(moveCard(off, 'queue', 'jobs'), 'queue', { width: 'wide', hidden: true })
    expect(hiddenProcesses(showCard(hidden, 'queue'))).toEqual(['STAMP'])
  })

  it('all show with a layout kept before they could be switched, or an unreadable list', () => {
    const kept = (off: unknown) => parseLayout(JSON.stringify([{ id: 'queue', width: 'wide', hidden: false, off }]))
    expect(hiddenProcesses(kept(undefined))).toEqual([])
    expect(hiddenProcesses(kept('STAMP'))).toEqual([])
    expect(hiddenProcesses(kept(['STAMP', 3, null, 'STAMP']))).toEqual(['STAMP'])
  })
})

describe('the columns each card takes', () => {
  const spans = (...widths: CardWidth[]) => spansOf(widths.map((w) => place('feed', w)))

  it('lays the default out as the design: 12, 8 + 4, 6 + 3 + 3', () => {
    expect(spansOf(shownCards(DEFAULT_LAYOUT))).toEqual([12, 8, 4, 6, 3, 3])
  })

  it('gives a wide card what its row leaves', () => {
    expect(spans('wide', 'small')).toEqual([9, 3])
    expect(spans('medium', 'wide')).toEqual([4, 8])
    expect(spans('wide', 'wide')).toEqual([6, 6])
    expect(spans('wide', 'full')).toEqual([8, 12]) // alone in its row: room for a medium one
  })

  it('never stretches a small or medium card', () => {
    expect(spans('small')).toEqual([3])
    expect(spans('medium', 'medium')).toEqual([4, 4])
    expect(spans('small', 'small', 'small', 'small', 'small')).toEqual([3, 3, 3, 3, 3])
  })

  it('takes nothing for no cards', () => {
    expect(spansOf([])).toEqual([])
  })

  it('pairs small and medium cards on a smaller screen, and leaves no half empty', () => {
    const halves = (...widths: CardWidth[]) => halvesOf(widths.map((w) => place('feed', w)))
    expect(halves('full', 'wide', 'medium', 'wide', 'small', 'small')).toEqual([12, 12, 12, 12, 6, 6])
    expect(halves('small', 'medium', 'small')).toEqual([6, 6, 12])
    expect(halves()).toEqual([])
  })
})
