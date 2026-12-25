import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { authApi, type AuthUser } from '../../lib/api.ts'
import { AuthContext, type Auth } from '../../lib/auth.ts'
import { isOutdated } from '../../lib/build.ts'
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
    const [me, outdated] = await Promise.all([authApi.login(username, password), isOutdated()])
    if (outdated) {
      // A newer build is out: load the login page again, logged in now, and the new code picks the screen.
      location.reload()
      return new Promise<AuthUser>(() => {})
    }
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
