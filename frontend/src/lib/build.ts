/** The build's own script in a page: its hashed name changes with every deploy. Null under Vite's dev server. */
export function entryScript(html: string): string | null {
  const tag = /<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/.exec(html)
  return tag ? tag[1]! : null
}

/** The script this tab runs. */
function runningScript(): string | null {
  return document.querySelector('script[type="module"][src^="/assets/"]')?.getAttribute('src') ?? null
}

async function servedPage(): Promise<string> {
  const res = await fetch('/index.html', { cache: 'no-store', signal: AbortSignal.timeout(2000) })
  return res.ok ? res.text() : ''
}

/** Whether the server has a newer build than this tab runs. A tab left open across a deploy keeps its old
 * code, which knew nothing of the new role Gudang benang: an empty menu and "undefined" as the role (the
 * user, 2026-12-25). No answer, or a page that cannot be read, counts as the same build: it never blocks a login. */
export async function isOutdated(
  running: string | null = runningScript(),
  served: () => Promise<string> = servedPage,
): Promise<boolean> {
  if (!running) return false
  try {
    const latest = entryScript(await served())
    return latest !== null && latest !== running
  } catch {
    return false
  }
}
