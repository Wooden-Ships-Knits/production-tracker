import { describe, expect, it, vi } from 'vitest'
import { ApiError, type AuthUser } from '../lib/api.ts'
import { checkSession } from '../lib/session.ts'

const user = { id: 0, name: 'Admin', role: 'admin' } as AuthUser
const now = () => Promise.resolve()

describe('checkSession', () => {
  it('asks again when the request never reached the server', async () => {
    const me = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(user)
    expect(await checkSession(me, now)).toBe(user)
    expect(me).toHaveBeenCalledTimes(2)
  })

  it('is logged out at once when the server says so', async () => {
    const me = vi.fn().mockRejectedValue(new ApiError(401, 'unauthorized', 'Belum login'))
    expect(await checkSession(me, now)).toBeNull()
    expect(me).toHaveBeenCalledTimes(1)
  })

  it('gives up while the server cannot be reached', async () => {
    const me = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await checkSession(me, now)).toBeNull()
    expect(me).toHaveBeenCalledTimes(4)
  })
})
