import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { ProtectedRoute, RoleRoute } from './components/ProtectedRoute'
import { AppLayout, NAV } from './layouts/AppLayout'
import type { UserRole } from './types'
import { LandingPage } from './pages/LandingPage'
import { LoginPage } from './pages/LoginPage'
import { SignupPage } from './pages/SignupPage'
import { DashboardPage } from './pages/DashboardPage'
import { TeamFormationPage } from './pages/TeamFormationPage'
import { ReviewManagementPage } from './pages/ReviewManagementPage'
import {
  AcademicPage,
  AiPage,
  AnalyticsPage,
  AuditPage,
  FilesPage,
  NotificationsPage,
  PatentsPage,
  ProfilePage,
  ProjectDetailPage,
  ProjectsPage,
  PublicationsPage,
  ReportsPage,
  ReviewsPage,
  RiskPage,
  SettingsPage,
  StudentsPage,
  TasksPage,
  TeamsPage,
  UsersPage,
} from './pages/Modules'

/** Looks up the allowed roles for a nested /app/* path from the single NAV source of truth
 *  in AppLayout, so the sidebar (what's shown) and the route guard (what's reachable) can
 *  never drift apart. Dynamic sub-routes (e.g. "projects/:id") inherit their parent's roles. */
function rolesFor(path: string): UserRole[] {
  const direct = NAV.find((n) => n.to === `/app/${path}`)
  if (direct) return direct.roles
  const base = path.split('/')[0]
  const parent = NAV.find((n) => n.to === `/app/${base}`)
  return parent?.roles ?? NAV.find((n) => n.to === '/app/dashboard')!.roles
}

function Guarded({ path, children }: { path: string; children: ReactNode }) {
  return <RoleRoute roles={rolesFor(path)}>{children}</RoleRoute>
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route element={<ProtectedRoute />}>
        <Route path="/app" element={<AppLayout />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<Guarded path="dashboard"><DashboardPage /></Guarded>} />
          <Route path="team-formation" element={<Guarded path="team-formation"><TeamFormationPage /></Guarded>} />
          <Route path="review-management" element={<Guarded path="review-management"><ReviewManagementPage /></Guarded>} />
          <Route path="students" element={<Guarded path="students"><StudentsPage /></Guarded>} />
          <Route path="teams" element={<Guarded path="teams"><TeamsPage /></Guarded>} />
          <Route path="projects" element={<Guarded path="projects"><ProjectsPage /></Guarded>} />
          <Route path="projects/:id" element={<Guarded path="projects/:id"><ProjectDetailPage /></Guarded>} />
          <Route path="tasks" element={<Guarded path="tasks"><TasksPage /></Guarded>} />
          <Route path="reports" element={<Guarded path="reports"><ReportsPage /></Guarded>} />
          <Route path="reviews" element={<Guarded path="reviews"><ReviewsPage /></Guarded>} />
          <Route path="risk" element={<Guarded path="risk"><RiskPage /></Guarded>} />
          <Route path="ai" element={<Guarded path="ai"><AiPage /></Guarded>} />
          <Route path="publications" element={<Guarded path="publications"><PublicationsPage /></Guarded>} />
          <Route path="patents" element={<Guarded path="patents"><PatentsPage /></Guarded>} />
          <Route path="files" element={<Guarded path="files"><FilesPage /></Guarded>} />
          <Route path="analytics" element={<Guarded path="analytics"><AnalyticsPage /></Guarded>} />
          <Route path="academic" element={<Guarded path="academic"><AcademicPage /></Guarded>} />
          <Route path="users" element={<Guarded path="users"><UsersPage /></Guarded>} />
          <Route path="audit" element={<Guarded path="audit"><AuditPage /></Guarded>} />
          <Route path="settings" element={<Guarded path="settings"><SettingsPage /></Guarded>} />
          <Route path="notifications" element={<Guarded path="notifications"><NotificationsPage /></Guarded>} />
          <Route path="profile" element={<ProfilePage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
