import type { AppState, Project, ProjectRisk } from '../types'
import { uid } from './ids'
import { computeProjectRiskValues } from '../../supabase/functions/_shared/projectRiskCore'

export function computeProjectRisk(project: Project, state: AppState): ProjectRisk {
  const risk = computeProjectRiskValues({
    project,
    tasks: state.tasks.filter((task) => task.projectId === project.id),
    milestones: state.milestones.filter((milestone) => milestone.projectId === project.id),
    reports: state.reports.filter((report) => report.projectId === project.id),
  })
  return { id: uid('risk'), projectId: project.id, ...risk, updatedAt: new Date().toISOString() }
}

export function refreshRisks(state: AppState): ProjectRisk[] {
  return state.projects.map((project) => computeProjectRisk(project, state))
}
