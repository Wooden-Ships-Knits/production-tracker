import { ApiError, type AuthUser } from './api.ts'

/** Pauses before asking again, in ms. */
const RETRY_AFTER = [200, 600, 1500]

/** Who is logged in, null when nobody. A check that got no answer is asked again before it counts as
 * logged out: right after leaving a page with the live stream open the browser sometimes drops the
 * request before it reaches the server, and the login page came up for a user still logged in. */
export async function checkSession(
  me: () => Promise<AuthUser>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms)),
): Promise<AuthUser | null> {
  for (const pause of [...RETRY_AFTER, null]) {
    try {
      return await me()
    } catch (e) {
      // The server answered (401: not logged in), or it cannot be reached.
      if (e instanceof ApiError || pause === null) return null
      await wait(pause)
    }
  }
  return null
}
