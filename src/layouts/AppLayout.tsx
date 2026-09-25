import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  Activity,
  Bell,
  BookOpen,
  Building2,
  ClipboardList,
  FileText,
  Folder,
  GraduationCap,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  Menu,
  ScrollText,
  Settings,
  ShieldAlert,
  Sparkles,
  Users,
  UsersRound,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { logout, useAppState, useSessionUser } from '../lib/store'
import type { UserRole } from '../types'
import { cn } from '../components/ui'

export const NAV: { to: string; label: string; icon: typeof LayoutDashboard; roles: UserRole[] }[] = [
  { to: '/app/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: all() },
  { to: '/app/team-formation', label: 'Team Formation', icon: UsersRound, roles: ['mini_coordinator', 'major_coordinator', 'admin'] },
  { to: '/app/students', label: 'Students', icon: GraduationCap, roles: ['mini_coordinator', 'major_coordinator', 'hod', 'admin'] },
  { to: '/app/teams', label: 'Teams', icon: Users, roles: ['mini_coordinator', 'major_coordinator', 'faculty', 'hod', 'team_lead', 'admin'] },
  { to: '/app/projects', label: 'Projects', icon: Folder, roles: all() },
  { to: '/app/tasks', label: 'Tasks', icon: ClipboardList, roles: ['student', 'team_lead', 'faculty', 'mini_coordinator', 'major_coordinator'] },
  { to: '/app/reports', label: 'Weekly Reports', icon: FileText, roles: ['student', 'team_lead', 'faculty', 'mini_coordinator', 'major_coordinator'] },
  { to: '/app/reviews', label: 'Reviews', icon: BookOpen, roles: ['faculty', 'mini_coordinator', 'major_coordinator'] },
  { to: '/app/review-management', label: 'Review Management', icon: BookOpen, roles: ['mini_coordinator', 'major_coordinator', 'admin'] },
  { to: '/app/risk', label: 'Risk', icon: ShieldAlert, roles: ['faculty', 'team_lead', 'hod', 'principal', 'mini_coordinator', 'major_coordinator', 'admin'] },
  { to: '/app/ai', label: 'AI Assistant', icon: Sparkles, roles: ['student', 'team_lead', 'faculty'] },
  { to: '/app/publications', label: 'Publications', icon: ScrollText, roles: all() },
  { to: '/app/patents', label: 'Patents', icon: Lightbulb, roles: all() },
  { to: '/app/files', label: 'Files', icon: Folder, roles: ['student', 'team_lead', 'faculty', 'admin'] },
  { to: '/app/analytics', label: 'Analytics', icon: Activity, roles: ['hod', 'principal', 'mini_coordinator', 'major_coordinator', 'admin'] },
  { to: '/app/academic', label: 'Academic', icon: Building2, roles: ['hod', 'principal', 'mini_coordinator', 'major_coordinator', 'admin'] },
  { to: '/app/users', label: 'Users', icon: Users, roles: ['admin'] },
  { to: '/app/audit', label: 'Audit logs', icon: ClipboardList, roles: ['admin'] },
  { to: '/app/settings', label: 'Settings', icon: Settings, roles: ['admin', 'principal'] },
  { to: '/app/notifications', label: 'Notifications', icon: Bell, roles: all() },
]

export function all(): UserRole[] {
  return ['principal', 'hod', 'mini_coordinator', 'major_coordinator', 'faculty', 'team_lead', 'student', 'admin']
}

const ROLE_LABEL: Record<UserRole, string> = {
  principal: 'Principal',
  hod: 'Head of Department',
  mini_coordinator: 'Mini Project Coordinator',
  major_coordinator: 'Major Project Coordinator',
  faculty: 'Faculty Guide',
  team_lead: 'Team Lead',
  student: 'Student',
  admin: 'System Administrator',
}

export function AppLayout() {
  const user = useSessionUser()
  const state = useAppState()
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const unread = state.notifications.filter((n) => n.userId === user?.id && !n.read).length
  const items = useMemo(() => NAV.filter((i) => user && i.roles.includes(user.role)), [user])

  if (!user) return null

  return (
    <div className="min-h-screen bg-canvas">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 w-64 border-r border-white/10 bg-navy-900 text-slate-200 transition-transform lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-16 items-center justify-between px-5">
          <div className="font-semibold tracking-tight text-white">AutoPM</div>
          <button className="lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu">
            <X size={18} />
          </button>
        </div>
        <nav className="h-[calc(100vh-8rem)] space-y-0.5 overflow-y-auto px-3 pb-6">
          {items.map((item) => {
            const Icon = item.icon
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-2 rounded-lg px-3 py-2 text-sm',
                    isActive ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5 hover:text-white',
                  )
                }
              >
                <Icon size={16} />
                {item.label}
                {item.to === '/app/notifications' && unread > 0 ? (
                  <span className="ml-auto rounded-full bg-teal-500 px-1.5 text-[10px] text-white">{unread}</span>
                ) : null}
              </NavLink>
            )
          })}
        </nav>
        <div className="absolute inset-x-0 bottom-0 border-t border-white/10 p-3">
          <button
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-300 hover:bg-white/5"
            onClick={() => {
              // BUGFIX: was logoutLocal(), which never signed out of Supabase in
              // production mode (see logout() in store.ts). Await it so we don't
              // navigate to /login before the Supabase session is actually cleared.
              void (async () => {
                await logout()
                nav('/login')
              })()
            }}
          >
            <LogOut size={16} />
            Sign out
          </button>
        </div>
      </aside>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-line bg-white/90 px-4 backdrop-blur">
          <button className="rounded-lg p-2 hover:bg-slate-100 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu size={18} />
          </button>
          <div className="hidden text-sm text-ink-600 lg:block">{state.institution.name}</div>
          <div className="ml-auto flex items-center gap-3">
            <div className="text-right">
              <div className="text-sm font-medium">{user.name}</div>
              <div className="text-xs text-ink-400">{ROLE_LABEL[user.role]}</div>
            </div>
            <div className="grid h-9 w-9 place-items-center rounded-full bg-navy-800 text-xs font-semibold text-white">
              {user.avatarInitials}
            </div>
          </div>
        </header>
        <main className="p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}

export { ROLE_LABEL }
