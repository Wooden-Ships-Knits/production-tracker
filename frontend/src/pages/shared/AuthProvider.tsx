import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { authApi, type AuthUser } from '../../lib/api.ts'
import { AuthContext, type Auth } from '../../lib/auth.ts'
import { checkSession } from '../../lib/session.ts'

/** Checks the session cookie once on load; login and logout update it for every screen. */
export default function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined)

  useEffect(() => {
    let stop = false
    void checkSession(authApi.me).then((me) => !stop && setUser(me))
    return () => {
      stop = true
    }
  }, [])

  const login = useCallback(async (username: string, password: string) => {
    const me = await authApi.login(username, password)
    setUser(me)
    return me
  }, [])

  const logout = useCallback(async () => {
    try {
      await authApi.logout()
    } finally {
      setUser(null)
    }
  }, [])

  const value = useMemo<Auth>(() => ({ user, login, logout }), [user, login, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
