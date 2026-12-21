/** The demo bar's band and its MODE DEMO label (spec 2026-12-21-demo-bar-design.md): shared by the bar
 * (DemoBar.tsx, loaded only on a demo server) and the login page, which shows only the label (the
 * user, 2026-12-21). sun-soft is see-through, so it is laid over the opaque page colour: what scrolls
 * under a pinned band is hidden. */
export const demoBand =
  'border-b border-sun/40 bg-snow bg-[linear-gradient(var(--color-sun-soft),var(--color-sun-soft))] text-ink'

/** "MODE DEMO" on the sun status colour (a word, not colour alone). */
export function DemoLabel() {
  return <span className="rounded bg-sun px-2 py-0.5 text-caption font-bold tracking-wide text-paper">MODE DEMO</span>
}
