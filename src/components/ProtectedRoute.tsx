import type { ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { getRemoteError, useAuthReady, useDataReady, useSessionUser } from '../lib/store'
import type { UserRole } from '../types'

export function ProtectedRoute({ roles }: { roles?: UserRole[] }) {
  const user = useSessionUser()
  const ready = useAuthReady()
  const dataReady = useDataReady()
  const remoteError = getRemoteError()
  const loc = useLocation()
  if (!ready) return <div className="grid min-h-screen place-items-center text-sm text-ink-600">Restoring secure session…</div>
  if (user && !dataReady) return <div className="grid min-h-screen place-items-center text-sm text-ink-600">Loading workspace data…</div>
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />
  if (remoteError) return <div className="grid min-h-screen place-items-center p-6 text-center text-sm text-rose-700">Unable to load production data: {remoteError}</div>
  if (roles && !roles.includes(user.role)) return <Navigate to="/app/dashboard" replace />
  return <Outlet />
}

/**
 * Guards a single leaf route by role. Unlike <ProtectedRoute>, this does not re-check
 * auth/session readiness (the outer <ProtectedRoute> around /app already does that) —
 * it only enforces "is this role allowed on this page", so it can wrap individual
 * <Route element={...}> entries without restructuring the route tree.
 */
export function RoleRoute({ roles, children }: { roles: UserRole[]; children: ReactNode }) {
  const user = useSessionUser()
  if (user && !roles.includes(user.role)) return <Navigate to="/app/dashboard" replace />
  return <>{children}</>
}
