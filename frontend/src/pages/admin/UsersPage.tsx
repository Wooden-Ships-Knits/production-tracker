import { useState, type FormEvent } from 'react'
import { adminApi, type LineOut, type UserAdmin, type UserRole } from '../../lib/api.ts'
import { ROLE_LABEL } from '../../lib/auth.ts'
import ExportButton from '../../components/ExportButton.tsx'
import { excelFileName, factoryToday, sheet } from '../../lib/excel.ts'
import { Field, FieldAction, Notice, PageHeader, Section } from './ui.tsx'
import { btn, input, tableEmpty, tableWrap, td, th } from './styles.ts'
import { panelThead } from '../../components/panel.ts'
import { errorText, useLoad } from './helpers.ts'
import { usePagination } from '../../components/usePagination.tsx'

type Message = { tone: 'ok' | 'error'; text: string }

/** What an account without a line covers: the admin every screen, the warehouse ST5 of every line, the yarn
 * warehouse the yarn of every line. */
function lineText(role: UserRole): string {
  if (role === 'yarn') return 'Semua line'
  return role === 'warehouse' ? 'ST5 (semua line)' : 'Semua line'
}

const EMPTY = { username: '', name: '', role: 'leader' as UserRole, line_id: '', password: '' }

/** The accounts as the table shows them; never a password (the API sends none). */
const userSheet = (users: UserAdmin[]) =>
  sheet<UserAdmin>(
    'Pengguna',
    [
      { header: 'Username', value: (u) => u.username },
      { header: 'Nama', value: (u) => u.name },
      { header: 'Role', value: (u) => ROLE_LABEL[u.role] },
      { header: 'Line', value: (u) => (u.role === 'leader' ? (u.line?.name ?? null) : lineText(u.role)) },
      { header: 'Status', value: (u) => (u.active ? 'Aktif' : 'Nonaktif') },
    ],
    users,
  )

export default function UsersPage() {
  const { data, error, reload } = useLoad(() => Promise.all([adminApi.users(), adminApi.lines()]))
  const [users, lines] = data ?? [undefined, []]
  const paged = usePagination(users ?? [], '', 'akun')
  const [form, setForm] = useState(EMPTY)
  const [message, setMessage] = useState<Message | null>(null)

  /** Run a change, report it, reload the list; true when it was saved. */
  const run = (work: Promise<unknown>, ok: string): Promise<boolean> =>
    work.then(
      () => {
        setMessage({ tone: 'ok', text: ok })
        reload()
        return true
      },
      (e: unknown) => {
        setMessage({ tone: 'error', text: errorText(e) })
        return false
      },
    )

  const create = async (event: FormEvent) => {
    event.preventDefault()
    const lineId = form.role === 'leader' ? Number(form.line_id || lines[0]?.id) || null : null
    const saved = await run(
      adminApi.createUser({
        username: form.username.trim().toLowerCase(),
        name: form.name.trim(),
        role: form.role,
        line_id: lineId,
        password: form.password,
      }),
      `Akun ${form.username.trim().toLowerCase()} dibuat`,
    )
    if (saved) setForm(EMPTY)
  }

  return (
    <>
      <PageHeader
        title="Pengguna dan login"
        intro={
          <>
            Leader Line hanya bisa membuka Produksi, Scanner HP, Dashboard line dan Shipment, dan hanya stasiun di
            line-nya sendiri. Gudang benang hanya bisa membuka Persiapan Benang dan Penerimaan Benang. Admin bisa membuka semua layar. Akun <code className="font-code">admin</code> bawaan
            (password dari <code className="font-code">ADMIN_PASSWORD</code>) selalu bisa masuk.
          </>
        }
      />
      {message && (
        <div className="mb-4">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {users && (
        <>
          <Section
            title="Daftar akun"
            aside={
              <ExportButton
                fileName={excelFileName(['Pengguna'], factoryToday())}
                sheets={() => [userSheet(users)]}
                disabled={users.length === 0}
              />
            }
          >
            <div className={tableWrap}>
              <table className="w-full border-collapse">
                <thead className={panelThead}>
                  <tr>
                    <th className={th}>Username</th>
                    <th className={th}>Nama</th>
                    <th className={th}>Role</th>
                    <th className={th}>Line</th>
                    <th className={th}>Status</th>
                    <th className={th}>
                      <span className="sr-only">Aksi</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {paged.rows.map((user) => (
                    <UserRow key={user.id} user={user} lines={lines} run={run} />
                  ))}
                </tbody>
              </table>
              {users.length === 0 && (
                <p className={tableEmpty}>Belum ada akun. Tambahkan leader line di bawah.</p>
              )}
              {paged.pager}
            </div>
          </Section>
        </>
      )}

      <Section title="Tambah akun">
        <form
          onSubmit={(e) => void create(e)}
          className="grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1.4fr_1fr_1fr_1.2fr_auto] sm:items-start"
        >
          <Field label="Username" hint="Huruf kecil, angka, titik, - atau _">
            <input
              className={input}
              value={form.username}
              required
              pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]{1,39}"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
            />
          </Field>
          <Field label="Nama">
            <input className={input} value={form.name} required onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Role">
            <select className={input} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}>
              <option value="leader">{ROLE_LABEL.leader}</option>
              <option value="warehouse">{ROLE_LABEL.warehouse}</option>
              <option value="yarn">{ROLE_LABEL.yarn}</option>
              <option value="admin">{ROLE_LABEL.admin}</option>
            </select>
          </Field>
          <Field label="Line">
            <select
              className={input}
              value={form.role === 'leader' ? form.line_id || String(lines[0]?.id ?? '') : ''}
              disabled={form.role !== 'leader'}
              onChange={(e) => setForm({ ...form, line_id: e.target.value })}
            >
              {form.role !== 'leader' && <option value="">{lineText(form.role)}</option>}
              {form.role === 'leader' &&
                lines.map((line) => (
                  <option key={line.id} value={line.id}>
                    {line.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Password" hint="Minimal 6 karakter">
            <input
              className={input}
              type="password"
              value={form.password}
              required
              minLength={6}
              autoComplete="new-password"
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
          </Field>
          <FieldAction>
            <button type="submit" className={btn.primary}>
              Tambah
            </button>
          </FieldAction>
        </form>
      </Section>
    </>
  )
}

function UserRow({
  user,
  lines,
  run,
}: {
  user: UserAdmin
  lines: LineOut[]
  run: (work: Promise<unknown>, ok: string) => Promise<boolean>
}) {
  const [password, setPassword] = useState<string | null>(null)

  const savePassword = (event: FormEvent) => {
    event.preventDefault()
    if (!password) return
    void run(adminApi.updateUser(user.id, { password }), `Password ${user.username} diganti`).then(
      (saved) => saved && setPassword(null),
    )
  }

  return (
    <tr>
      <td className={`${td} font-code`}>{user.username}</td>
      <td className={`${td} font-semibold`}>{user.name}</td>
      <td className={td}>{ROLE_LABEL[user.role]}</td>
      <td className={td}>
        {user.role === 'leader' ? (
          <select
            aria-label={`Line ${user.username}`}
            className={`${input} h-8 w-40`}
            value={user.line?.id ?? ''}
            onChange={(e) =>
              void run(
                adminApi.updateUser(user.id, { line_id: Number(e.target.value) }),
                `${user.name} sekarang leader ${lines.find((l) => l.id === Number(e.target.value))?.name ?? 'line lain'}`,
              )
            }
          >
            {lines.map((line) => (
              <option key={line.id} value={line.id}>
                {line.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-muted">{lineText(user.role)}</span>
        )}
      </td>
      <td className={`${td} ${user.active ? 'text-kale-ink' : 'text-muted'}`}>{user.active ? 'Aktif' : 'Nonaktif'}</td>
      <td className={`${td} text-right`}>
        {password === null ? (
          <div className="flex justify-end gap-2">
            <button type="button" className={btn.small} onClick={() => setPassword('')}>
              Ganti password
            </button>
            <button
              type="button"
              className={btn.small}
              onClick={() =>
                void run(
                  adminApi.updateUser(user.id, { active: !user.active }),
                  `${user.username} ${user.active ? 'dinonaktifkan' : 'diaktifkan'}`,
                )
              }
            >
              {user.active ? 'Nonaktifkan' : 'Aktifkan'}
            </button>
          </div>
        ) : (
          <form onSubmit={savePassword} className="flex justify-end gap-2">
            <input
              aria-label={`Password baru ${user.username}`}
              className={`${input} h-8 w-40`}
              type="password"
              minLength={6}
              required
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="submit" className={btn.small}>
              Simpan
            </button>
            <button type="button" className={btn.small} onClick={() => setPassword(null)}>
              Batal
            </button>
          </form>
        )}
      </td>
    </tr>
  )
}
