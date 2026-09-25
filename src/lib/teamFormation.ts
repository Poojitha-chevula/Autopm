import type { CsvStudentRow, TeamRules } from '../types'

export interface FormedGroup {
  name: string
  members: ParsedStudent[]
  avgCgpa: number
  backlogCount: number
}

export interface ParsedStudent {
  studentId: string
  name: string
  email: string
  department: string
  year: number
  section: string
  cgpa: number
  backlogs: number
}

export function rowsToStudents(rows: CsvStudentRow[]): ParsedStudent[] {
  return rows.map((r) => ({
    studentId: r.student_id,
    name: r.name,
    email: r.email,
    department: r.department,
    year: Number(r.year),
    section: r.section.toUpperCase(),
    cgpa: Number(r.cgpa),
    backlogs: Number(r.backlogs),
  }))
}

export function generateBalancedTeams(students: ParsedStudent[], rules: TeamRules): {
  teams: FormedGroup[]
  excluded: { student: ParsedStudent; reason: string }[]
} {
  // BUGFIX: teamCount was computed as Math.floor(ranked.length / rules.teamSize) with no
  // guard on rules.teamSize itself. A team size of 0 (reachable by typing "0" into the
  // Team Size field, which only had a cosmetic HTML min/max) made teamCount === Infinity,
  // and Array.from({ length: Infinity }) below threw an uncaught
  // `RangeError: Invalid array length`, crashing team generation. A negative or
  // non-numeric size (blank field, NaN) failed the same way. Fail with a clear, catchable
  // error instead so the caller can show the user a real message.
  if (!Number.isFinite(rules.teamSize) || !Number.isInteger(rules.teamSize) || rules.teamSize < 1) {
    throw new Error('Team size must be a whole number of at least 1.')
  }

  const excluded: { student: ParsedStudent; reason: string }[] = []
  const eligible: ParsedStudent[] = []

  for (const s of students) {
    if (s.cgpa < rules.minCgpa || s.cgpa > rules.maxCgpa) {
      excluded.push({ student: s, reason: `CGPA ${s.cgpa} outside ${rules.minCgpa}–${rules.maxCgpa}` })
      continue
    }
    if (s.backlogs > rules.maxBacklogsPerStudent) {
      excluded.push({ student: s, reason: `Backlogs ${s.backlogs} exceed limit ${rules.maxBacklogsPerStudent}` })
      continue
    }
    eligible.push(s)
  }

  const ranked = [...eligible].sort((a, b) => b.cgpa - a.cgpa)
  const teamCount = Math.max(1, Math.floor(ranked.length / rules.teamSize))
  const buckets: ParsedStudent[][] = Array.from({ length: teamCount }, () => [])

  if (rules.balanceCgpa) {
    let dir = 1
    let i = 0
    for (const student of ranked) {
      buckets[i]!.push(student)
      i += dir
      if (i === teamCount) {
        dir = -1
        i = teamCount - 1
      } else if (i < 0) {
        dir = 1
        i = 0
      }
    }
  } else {
    ranked.forEach((s, idx) => {
      buckets[idx % teamCount]!.push(s)
    })
  }

  const leftover = buckets.flatMap((b) => (b.length > rules.teamSize ? b.splice(rules.teamSize) : []))
  leftover.forEach((s) => {
    const target = buckets.reduce((best, cur) => (cur.length < best.length ? cur : best))
    if (target.length < rules.teamSize + 1) target.push(s)
    else excluded.push({ student: s, reason: 'Could not place without exceeding team size' })
  })

  for (const bucket of buckets) {
    while (bucket.filter((m) => m.backlogs > 0).length > rules.maxBacklogStudentsPerTeam) {
      const extra = bucket.findIndex((m) => m.backlogs > 0)
      if (extra < 0) break
      const [moved] = bucket.splice(extra, 1)
      const dest = buckets.find(
        (b) => b !== bucket && b.filter((m) => m.backlogs > 0).length < rules.maxBacklogStudentsPerTeam,
      )
      if (dest && moved) dest.push(moved)
      else if (moved) {
        excluded.push({ student: moved, reason: 'Backlog students per team limit' })
      }
    }
  }

  const teams: FormedGroup[] = buckets
    .filter((b) => b.length)
    .map((members, idx) => ({
      name: teamLabel(idx),
      members,
      avgCgpa: avg(members.map((m) => m.cgpa)),
      backlogCount: members.filter((m) => m.backlogs > 0).length,
    }))

  return { teams, excluded }
}

// BUGFIX: `Team ${String.fromCharCode(65 + idx)}` only produces a valid single letter for
// idx 0-25; at idx 26 it starts emitting non-letter characters (code point 91 is '[', not
// 'AA'), and drifts further from a real name as idx grows. Spreadsheet-style base-26 labeling
// (A, B, ... Z, AA, AB, ...) keeps every team name readable no matter how large the cohort is.
function teamLabel(idx: number): string {
  let n = idx
  let label = ''
  do {
    label = String.fromCharCode(65 + (n % 26)) + label
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return `Team ${label}`
}

function avg(nums: number[]) {
  if (!nums.length) return 0
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100
}

export function swapMembers(teams: FormedGroup[], fromTeam: number, fromIdx: number, toTeam: number, toIdx: number) {
  const next = teams.map((t) => ({ ...t, members: [...t.members] }))
  const a = next[fromTeam]?.members[fromIdx]
  const b = next[toTeam]?.members[toIdx]
  if (!a || !b) return teams
  next[fromTeam]!.members[fromIdx] = b
  next[toTeam]!.members[toIdx] = a
  return next.map((t) => ({
    ...t,
    avgCgpa: avg(t.members.map((m) => m.cgpa)),
    backlogCount: t.members.filter((m) => m.backlogs > 0).length,
  }))
}
