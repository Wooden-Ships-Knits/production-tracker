import { describe, expect, it } from 'vitest'
import type { AuthUser } from '../lib/api.ts'
import { SCREENS } from '../lib/auth.ts'
import { sidebarGroups } from '../pages/shared/sidebar.ts'

const user = (role: AuthUser['role']): AuthUser => ({
  id: 1,
  username: role,
  name: role,
  role,
  line: role === 'leader' ? { id: 1, code: 'PARWATI', name: 'Line Parwati' } : null,
})

const main = (role: AuthUser['role']) => sidebarGroups(user(role))[0]!.items.map((s) => s.to)

describe('the sidebar', () => {
  it('has Dashboard line at the very top, for every role (the user, 2026-12-24)', () => {
    for (const role of ['admin', 'leader', 'warehouse'] as const) expect(main(role)[0]).toBe('/dashboard')
  })

  it('leaves no screen out: an admin finds every one of them, once', () => {
    const paths = sidebarGroups(user('admin')).flatMap((g) => g.items.map((s) => s.to))
    expect([...paths].sort()).toEqual(SCREENS.map((s) => s.to).sort())
  })

  it('leaves out a group the user may open nothing of', () => {
    expect(sidebarGroups(user('leader')).map((g) => g.key)).toEqual(['main', 'reports'])
    expect(sidebarGroups(user('admin')).map((g) => g.key)).toEqual(['main', 'reports', 'manage'])
  })
})
