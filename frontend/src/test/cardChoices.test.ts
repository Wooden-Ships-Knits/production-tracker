import { describe, expect, it } from 'vitest'
import { choiceLabel, parseChoice } from '../pages/production/cardChoices.ts'

describe('Realtime cards with a choice', () => {
  it('shows the kanban number until another is kept', () => {
    expect(parseChoice('target', null)).toBe('kanban')
    expect(parseChoice('target', 'kanban,now')).toBe('kanban')
    expect(parseChoice('received', '')).toBe('kanban')
  })

  it('reads a kept choice of its own card only', () => {
    expect(parseChoice('target', 'now')).toBe('now')
    expect(parseChoice('received', 'day')).toBe('day')
    expect(parseChoice('received', 'now')).toBe('kanban')
  })

  it('names each choice', () => {
    expect(choiceLabel('target', 'now')).toBe('Target saat ini')
    expect(choiceLabel('received', 'day')).toBe('Diterima ST5 hari ini')
  })
})
