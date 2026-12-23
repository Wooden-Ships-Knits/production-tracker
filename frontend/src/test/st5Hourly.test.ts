import { describe, expect, it } from 'vitest'
import { averageLabel, changeMark, dayProgress, hourText, pill, pillTone, projectionNote, targetNowFoot } from '../pages/production/st5Hourly.ts'

describe('Output per jam ST5', () => {
  it('labels the hours, the running one with a star', () => {
    expect(hourText({ hour: 7, running: false })).toBe('07.00')
    expect(hourText({ hour: 18, running: true })).toBe('18.00*')
  })

  it('rounds the average up', () => {
    expect(averageLabel(0)).toBe('0')
    expect(averageLabel(3)).toBe('3')
    expect(averageLabel(3.01)).toBe('4')
    expect(averageLabel(0.4)).toBe('1')
  })

  it('marks an hour against the previous work day with an arrow', () => {
    expect(changeMark(null)).toBeNull()
    expect(changeMark(3)).toEqual({ glyph: '↑', text: '+3', tone: 'up' })
    expect(changeMark(-2)).toEqual({ glyph: '↓', text: '−2', tone: 'down' })
    expect(changeMark(0)).toEqual({ glyph: '=', text: '0', tone: 'same' })
  })

  it('says how far the day is and whether the target counts', () => {
    expect(targetNowFoot({ today: true, effective_hours: 3.5, in_break: false })).toBe('3,50 jam kerja efektif · Target kumulatif')
    expect(targetNowFoot({ today: true, effective_hours: 5, in_break: true })).toBe('5,00 jam kerja efektif · Istirahat')
    expect(targetNowFoot({ today: false, effective_hours: 7, in_break: false })).toBe('7,00 jam kerja efektif · hari penuh')
  })

  it('notes the projection against the day target', () => {
    expect(projectionNote({ today: true, projection: null, target_day: null })).toBe('Kapasitas line belum diisi')
    expect(projectionNote({ today: true, projection: null, target_day: 100 })).toBe('Menunggu data hari ini')
    expect(projectionNote({ today: true, projection: 120, target_day: 100 })).toBe('Mencapai target harian')
    expect(projectionNote({ today: true, projection: 1180.4, target_day: 1500 })).toBe('Selisih target harian −320 pcs')
  })

  it('shows a ratio as a percentage with one decimal', () => {
    expect(pill(null)).toBe('—%')
    expect(pill(0.875)).toBe('87,5%')
  })

  it('tones a pill with an arrow, never colour alone', () => {
    expect(pillTone(null)).toEqual({ glyph: '', tone: 'plain' })
    expect(pillTone(1.02)).toEqual({ glyph: '↑', tone: 'good' })
    expect(pillTone(0.95)).toEqual({ glyph: '', tone: 'plain' })
    expect(pillTone(0.252)).toEqual({ glyph: '↓', tone: 'short' })
  })

  it('measures the work day against the longest line', () => {
    const line = { line: 'X', capacity: 1, effective_hours: 0, target_now: 0, received: 0, projection: null, mp: null, efficiency: null, by_hour: [], hour_targets: [] }
    expect(dayProgress({ effective_hours: 3, lines: [] })).toBeNull()
    expect(dayProgress({ effective_hours: 3, lines: [{ ...line, hours: 6 }, { ...line, hours: null }] })).toBe(0.5)
    expect(dayProgress({ effective_hours: 9, lines: [{ ...line, hours: 8 }] })).toBe(1)
  })
})
