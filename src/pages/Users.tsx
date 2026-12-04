/** Users and roles: the administrator's screen.
 *
 * Each person has one role, and the role decides what they can do (the roles
 * and role_permissions tables, set in migrations; nobody edits a role here).
 * Creating an account calls the admin-users Edge Function (the one place
 * that still needs the service_role key) and gets back a starting password
 * shown once; the role is then set on the new profile. Changing someone's
 * role or switching them off is a plain profiles write, checked by
 * `is_admin()`. The database also refuses changing your own role, switching
 * yourself off, or removing the last Admin, and logs every role change. */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { BannerToast } from '../components/Toast'
import { ApiError, adminAction } from '../api/client'
import { supabase } from '../lib/supabase'
import type { PermissionDef, RoleDef } from '../api/types'
import { useAuth } from '../auth/AuthProvider'
import { Loading } from '../components/Loading'
import { formatDateTime } from '../lib/format'

interface UserRow {
  id: string
  email: string
  name: string
  job_title: string | null
  role: string
  is_active: boolean
  must_change_password: boolean
  last_login_at: string | null
}

type Editing =
  | { mode: 'create' }
  | { mode: 'edit'; user: UserRow }
  | null

async function loadUsers(): Promise<UserRow[]> {
  const { data, error } = await supabase.from('profiles').select('*').order('name')
  if (error) throw error
  return (data ?? []).map((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    job_title: row.job_title,
    role: row.role ?? (row.is_admin ? 'admin' : ''),
    is_active: row.is_active,
    must_change_password: row.must_change_password,
    last_login_at: row.last_login_at,
  }))
}

const errText = (caught: unknown, fallback: string) =>
  caught instanceof ApiError || caught instanceof Error
    ? caught.message
    : (caught as { message?: string } | null)?.message ?? fallback

export default function Users() {
  const { meta, me, refresh } = useAuth()
  const [users, setUsers] = useState<UserRow[] | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [banner, setBanner] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      setUsers(await loadUsers())
    } catch (caught) {
      setBanner({ kind: 'bad', text: errText(caught, 'Could not load users') })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  if (!meta) return <Loading label="Loading" />
  if (!users && banner?.kind === 'bad') {
    return (
      <div className="card pad narrow-card">
        <h2 className="card-title">Could not load users</h2>
        <p className="muted">{banner.text}</p>
        <button className="btn" type="button" onClick={() => { setBanner(null); void load() }}>
          Try again
        </button>
      </div>
    )
  }
  if (!users) return <Loading label="Loading users" />

  const roleOf = (key: string) => meta.roles.find((r) => r.key === key)

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Users and roles</h1>
          <p className="page-sub">
            Each person has one role, and the role decides what they can do. Admin can do everything.
          </p>
        </div>
        <button className="btn primary" type="button" onClick={() => setEditing({ mode: 'create' })}>
          Add a user
        </button>
      </header>

      <BannerToast banner={banner} onShown={() => setBanner(null)} />

      <div className="notice small">
        The starting password is shown here once when you create an account or reset someone's
        password — pass it on by a route you trust.
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Status</th>
              <th>Last signed in</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr
                key={user.id}
                className="clickable"
                onClick={() => setEditing({ mode: 'edit', user })}
              >
                <td>
                  <strong>{user.name}</strong>
                  {user.job_title && <div className="small muted">{user.job_title}</div>}
                </td>
                <td className="mono">{user.email}</td>
                <td>
                  <span className={user.role === 'admin' ? 'chip brand' : 'chip'}>
                    {roleOf(user.role)?.label ?? 'No role'}
                  </span>
                </td>
                <td>
                  {!user.is_active ? (
                    <span className="chip bad">Switched off</span>
                  ) : user.must_change_password ? (
                    <span className="chip warn">Must set a password</span>
                  ) : (
                    <span className="chip good">Active</span>
                  )}
                </td>
                <td className="mono small">
                  {user.last_login_at ? formatDateTime(user.last_login_at) : 'never'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <UserDrawer
          key={editing.mode === 'edit' ? editing.user.id : 'create'}
          editing={editing}
          roles={meta.roles}
          catalogue={meta.permission_catalogue}
          onClose={() => setEditing(null)}
          onSaved={async (message) => {
            setBanner({ kind: 'ok', text: message })
            setEditing(null)
            await load()
            if (editing.mode === 'edit' && editing.user.id === me?.id) await refresh()
          }}
          onError={(message) => setBanner({ kind: 'bad', text: message })}
        />
      )}
    </>
  )
}

/** What a role can do, read-only, grouped the way the permission catalogue groups it. */
function RoleRights({ role, catalogue }: { role: RoleDef | undefined; catalogue: PermissionDef[] }) {
  if (!role) return null
  if (role.key === 'admin') {
    return <p className="muted small">Everything, including managing users, roles and settings.</p>
  }
  const held = new Set(role.permissions)
  const groups = new Map<string, string[]>()
  for (const p of catalogue) {
    if (!held.has(p.key)) continue
    groups.set(p.group, [...(groups.get(p.group) ?? []), p.label])
  }
  if (groups.size === 0) return <p className="muted small">Nothing yet.</p>
  return (
    <dl className="kv">
      {[...groups].map(([group, labels]) => (
        <div key={group} style={{ display: 'contents' }}>
          <dt>{group}</dt>
          <dd>{labels.join(' · ')}</dd>
        </div>
      ))}
    </dl>
  )
}

interface DrawerProps {
  editing: NonNullable<Editing>
  roles: RoleDef[]
  catalogue: PermissionDef[]
  onClose: () => void
  onSaved: (message: string) => void | Promise<void>
  onError: (message: string) => void
}

function UserDrawer({ editing, roles, catalogue, onClose, onSaved, onError }: DrawerProps) {
  const { me } = useAuth()
  const creating = editing.mode === 'create'
  const existing = editing.mode === 'edit' ? editing.user : null

  const [name, setName] = useState(existing?.name ?? '')
  const [email, setEmail] = useState(existing?.email ?? '')
  const [jobTitle, setJobTitle] = useState(existing?.job_title ?? '')
  const [roleKey, setRoleKey] = useState(existing?.role || 'sales')
  const [isActive, setIsActive] = useState(existing?.is_active ?? true)
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<{ name: string; email: string; initial_password: string; warning?: string } | null>(null)
  const [resetPasswordValue, setResetPasswordValue] = useState<string | null>(null)

  const role = useMemo(() => roles.find((r) => r.key === roleKey), [roles, roleKey])
  const editingSelf = existing?.id === me?.id

  async function save() {
    setBusy(true)
    try {
      if (creating) {
        const result = await adminAction<{ id: string; name: string; email: string; initial_password: string }>(
          'create_user',
          {
            email: email.trim(),
            name: name.trim(),
            job_title: jobTitle.trim() || null,
            profile_template: roleKey,
            permissions: [],
            is_admin: roleKey === 'admin',
          },
        )
        // A new account starts as Field Staff; set the role picked here.
        const { error } = await supabase.from('profiles').update({ role: roleKey }).eq('id', result.id)
        setCreated({
          ...result,
          warning: error ? `The account was made, but its role could not be set (${error.message}). Open it and pick the role again.` : undefined,
        })
      } else if (existing) {
        const changes: Record<string, unknown> = { name: name.trim(), job_title: jobTitle.trim() || null }
        if (roleKey !== existing.role) changes.role = roleKey
        if (isActive !== existing.is_active) changes.is_active = isActive
        const { error } = await supabase.from('profiles').update(changes).eq('id', existing.id)
        if (error) throw error
        await onSaved(`${name} updated.`)
      }
    } catch (caught) {
      onError(errText(caught, 'Could not save'))
    } finally {
      setBusy(false)
    }
  }

  async function resetPassword() {
    if (!existing) return
    setBusy(true)
    try {
      const result = await adminAction<{ message: string; initial_password: string }>('reset_password', {
        user_id: existing.id,
      })
      setResetPasswordValue(result.initial_password)
      // written to the audit log (an older database without the function just skips it)
      await supabase.rpc('log_password_reset', { p_user: existing.id })
    } catch (caught) {
      onError(errText(caught, 'Could not reset the password'))
    } finally {
      setBusy(false)
    }
  }

  if (created) {
    return (
      <Drawer title="Account created" onClose={() => void onSaved(`${created.name} added.`)}>
        <div className="notice">
          <p>
            <strong>{created.name}</strong> can sign in with the email <code>{created.email}</code>{' '}
            and this starting password. Pass it on by a route you trust — it is shown once and is
            not stored anywhere readable.
          </p>
          <p className="password-reveal mono">{created.initial_password}</p>
          <p className="small">
            They will be asked to choose their own password before they can use the system.
          </p>
        </div>
        {created.warning && <div className="notice warn small">{created.warning}</div>}
        <div className="drawer-actions">
          <button className="btn primary" type="button" onClick={() => void onSaved(`${created.name} added.`)}>
            Done
          </button>
        </div>
      </Drawer>
    )
  }

  if (resetPasswordValue) {
    return (
      <Drawer title="Password reset" onClose={() => void onSaved('Password reset.')}>
        <div className="notice">
          <p>
            New starting password for <strong>{existing?.name}</strong>. Pass it on by a route you
            trust — it is shown once.
          </p>
          <p className="password-reveal mono">{resetPasswordValue}</p>
        </div>
        <div className="drawer-actions">
          <button className="btn primary" type="button" onClick={() => void onSaved('Password reset.')}>
            Done
          </button>
        </div>
      </Drawer>
    )
  }

  return (
    <Drawer title={creating ? 'Add a user' : existing?.name ?? 'Edit user'} onClose={onClose}>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="u-name">Full name</label>
          <input id="u-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </div>
        <div className="field">
          <label htmlFor="u-email">Email address</label>
          <input
            id="u-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={!creating}
            spellCheck={false}
          />
          {!creating && <p className="field-hint">The sign-in address cannot be changed.</p>}
        </div>
        <div className="field">
          <label htmlFor="u-title">Job title</label>
          <input id="u-title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="u-role">Role</label>
          <select id="u-role" value={roleKey} disabled={editingSelf} onChange={(e) => setRoleKey(e.target.value)}>
            {!role && <option value={roleKey}>Pick a role</option>}
            {roles.map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>
          {role && <p className="field-hint">{role.description}</p>}
          {editingSelf && <p className="field-hint">You can’t change your own role. Ask another Admin.</p>}
        </div>
      </div>

      {!creating && (
        <div className="switch-row">
          <label className="check">
            <input
              type="checkbox"
              checked={isActive}
              disabled={editingSelf}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            <span className="check-body">
              <span className="check-label">Account switched on</span>
              <span className="check-hint">
                Switching this off blocks them at once.
                {editingSelf && ' You can’t switch off your own account.'}
              </span>
            </span>
          </label>
        </div>
      )}

      <h3 className="section-title">What {role?.label ?? 'this role'} can do</h3>
      <p className="muted small">
        Set on the role, the same for everyone who has it. The database checks it on every request.
      </p>
      <RoleRights role={role} catalogue={catalogue} />

      <div className="drawer-actions">
        <button className="btn primary" type="button" onClick={() => void save()} disabled={busy || !name || !email || !role}>
          {busy ? 'Saving…' : creating ? 'Create the account' : 'Save changes'}
        </button>
        <button className="btn ghost" type="button" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        {!creating && (
          <button className="btn danger push" type="button" onClick={() => void resetPassword()} disabled={busy}>
            Reset their password
          </button>
        )}
      </div>
    </Drawer>
  )
}

function Drawer({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      <button className="scrim" type="button" aria-label="Close" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={title}>
        <header className="drawer-head">
          <h2>{title}</h2>
          <button className="btn ghost sm" type="button" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="drawer-body">{children}</div>
      </aside>
    </>
  )
}