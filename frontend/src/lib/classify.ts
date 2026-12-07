// What a scanned code is: a command card, an operator's NIK, or a production barcode.

export type Command = 'MULAI' | 'SELESAI' | 'LOGOUT'

export type Scanned =
  | { kind: 'product'; barcode: string }
  | { kind: 'operator'; badge: string }
  | { kind: 'command'; command: Command }
  | { kind: 'invalid'; raw: string }

const COMMAND = /^CMD-(MULAI|SELESAI|LOGOUT)$/
const NIK = /^\d{1,6}$/
// GENERATE CODE is 9-13 digits; a few carry a suffix such as 219151-EXC3.
const PRODUCT = /^[0-9A-Z-]{6,16}$/

export function classifyScan(raw: string): Scanned {
  const code = raw.trim().toUpperCase()
  const command = COMMAND.exec(code)
  if (command) return { kind: 'command', command: command[1] as Command }
  if (code.startsWith('CMD-')) return { kind: 'invalid', raw: raw.trim() } // unknown command card
  if (NIK.test(code)) return { kind: 'operator', badge: code }
  if (PRODUCT.test(code)) return { kind: 'product', barcode: code }
  return { kind: 'invalid', raw: raw.trim() }
}
