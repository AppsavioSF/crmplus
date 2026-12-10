/** Route guards.
 *
 * These keep the wrong screen off the page; they are not the security boundary.
 * The API checks every permission again on every request, because anything the
 * browser decides can be bypassed by anyone willing to open the console. */

import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from './AuthProvider'
import { Loading } from '../components/Loading'
import { DASHBOARDS, type DashboardPath } from '../lib/dashboardAccess'

export function RequireAuth() {
  const { me, ready } = useAuth()
  const location = useLocation()

  if (!ready) return <Loading label="Checking your session" />
  if (!me) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  // Everything is out of reach until a forced password change is done.
  if (me.must_change_password) return <Navigate to="/change-password" replace />
  return <Outlet />
}

export function RequireGuest() {
  const { me, ready } = useAuth()
  if (!ready) return <Loading label="Loading" />
  if (me?.must_change_password) return <Navigate to="/change-password" replace />
  if (me) return <Navigate to="/" replace />
  return <Outlet />
}

export function RequirePermission({ permission }: { permission: string }) {
  const { can, meta } = useAuth()
  if (can(permission)) return <Outlet />

  const label = meta?.permission_catalogue.find((p) => p.key === permission)?.label
  return (
    <div className="card pad narrow-card">
      <h2 className="card-title">Not available to your account</h2>
      <p className="muted">
        Your role doesn’t include “{label ?? permission}”. An Admin can change your role under
        Users and roles.
      </p>
    </div>
  )
}
/** A dashboard opened by its address: the same rule as the menu (role and right; Admin always). */
export function RequireDashboard({ path }: { path: DashboardPath }) {
  const { me, canAny, meta } = useAuth()
  const rule = DASHBOARDS[path]
  if (me?.is_admin || ((rule.roles as readonly string[]).includes(me?.role ?? '') && canAny(...rule.anyOf))) return <Outlet />
  const role = meta?.roles.find((r) => r.key === me?.role)?.label ?? 'your role'
  return (
    <div className="card pad narrow-card">
      <h2 className="card-title">Not available to your account</h2>
      <p className="muted">
        This dashboard is not part of {role === 'your role' ? role : `the ${role} role`}. An Admin can change your role under
        Users and roles.
      </p>
    </div>
  )
}
