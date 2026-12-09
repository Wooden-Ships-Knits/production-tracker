import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

// Read-API key for the TV dashboard and the report. Kept on the device; a key passed in the
// URL (?key=...) is remembered and then removed from the address bar.
const KEY_STORAGE = 'pt.readKey.v1'

function storedKey(): string | null {
  try {
    return localStorage.getItem(KEY_STORAGE)
  } catch {
    return null
  }
}

function saveKey(key: string): void {
  try {
    localStorage.setItem(KEY_STORAGE, key)
  } catch {
    // no storage: the key stays in memory for this visit
  }
}

/** A TV that was set up with a read key (stored, or ?key= in the address) may show the
 * dashboard without anyone logged in. */
export function hasReadKey(search: string): boolean {
  return Boolean(new URLSearchParams(search).get('key') ?? storedKey())
}

/** The key to send (undefined = rely on the login cookie), and what to do on a 401. */
export function useReadKey() {
  const [params, setParams] = useSearchParams()
  const [key, setKey] = useState<string | null>(() => params.get('key') ?? storedKey())
  const [needKey, setNeedKey] = useState(false)

  useEffect(() => {
    const fromUrl = params.get('key')
    if (fromUrl) {
      saveKey(fromUrl)
      params.delete('key')
      setParams(params, { replace: true })
    }
  }, [params, setParams])

  return {
    apiKey: key ?? undefined,
    needKey,
    askForKey: () => setNeedKey(true),
    acceptKey: (value: string) => {
      saveKey(value)
      setKey(value)
      setNeedKey(false)
    },
  }
}
