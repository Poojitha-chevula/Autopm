import type { CsvStudentRow, ValidationIssue } from '../types'

const REQUIRED = ['student_id', 'name', 'email', 'department', 'year', 'section', 'cgpa', 'backlogs'] as const

export function parseCsv(text: string): { headers: string[]; rows: CsvStudentRow[] } {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim().length)
  if (!lines.length) return { headers: [], rows: [] }
  const headers = splitLine(lines[0]!).map((h) => h.trim().toLowerCase())
  const rows = lines.slice(1).map((line) => {
    const cols = splitLine(line)
    const rec: Record<string, string> = {}
    headers.forEach((h, i) => {
      rec[h] = (cols[i] ?? '').trim()
    })
    return rec as unknown as CsvStudentRow
  })
  return { headers, rows }
}

function splitLine(line: string) {
  const out: string[] = []
  let cur = ''
  let q = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      q = !q
      continue
    }
    if (ch === ',' && !q) {
      out.push(cur)
      cur = ''
      continue
    }
    cur += ch
  }
  out.push(cur)
  return out
}

export function validateStudentRows(headers: string[], rows: CsvStudentRow[]) {
  const issues: ValidationIssue[] = []
  const missingHeaders = REQUIRED.filter((h) => !headers.includes(h))
  missingHeaders.forEach((h) => {
    issues.push({ row: 0, field: h, message: 'Required column is missing', value: '' })
  })

  const seenIds = new Set<string>()
  const seenEmails = new Set<string>()

  rows.forEach((row, idx) => {
    const n = idx + 2
    if (!row.student_id) issues.push({ row: n, field: 'student_id', message: 'Student ID is required', value: '' })
    else if (seenIds.has(row.student_id)) {
      issues.push({ row: n, field: 'student_id', message: 'Duplicate student ID', value: row.student_id })
    } else seenIds.add(row.student_id)

    if (!row.name) issues.push({ row: n, field: 'name', message: 'Name is required', value: row.name ?? '' })

    if (!row.email) issues.push({ row: n, field: 'email', message: 'Email is required', value: '' })
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) {
      issues.push({ row: n, field: 'email', message: 'Email format is invalid', value: row.email })
    } else if (seenEmails.has(row.email.toLowerCase())) {
      issues.push({ row: n, field: 'email', message: 'Duplicate email', value: row.email })
    } else seenEmails.add(row.email.toLowerCase())

    if (!row.department) issues.push({ row: n, field: 'department', message: 'Department is required', value: '' })

    const year = Number(row.year)
    if (!Number.isInteger(year) || year < 1 || year > 4) {
      issues.push({ row: n, field: 'year', message: 'Year must be an integer from 1 to 4', value: row.year ?? '' })
    }

    if (!row.section || !/^[A-Za-z]$/.test(row.section)) {
      issues.push({ row: n, field: 'section', message: 'Section must be a single letter', value: row.section ?? '' })
    }

    const cgpa = Number(row.cgpa)
    if (Number.isNaN(cgpa) || cgpa < 0 || cgpa > 10) {
      issues.push({ row: n, field: 'cgpa', message: 'CGPA must be a number between 0 and 10', value: row.cgpa ?? '' })
    }

    const backlogs = Number(row.backlogs)
    if (!Number.isInteger(backlogs) || backlogs < 0) {
      issues.push({
        row: n,
        field: 'backlogs',
        message: 'Backlogs must be a whole number of 0 or more',
        value: row.backlogs ?? '',
      })
    }
  })

  const invalidRows = new Set(issues.filter((i) => i.row > 0).map((i) => i.row))
  const valid = rows.filter((_, idx) => !invalidRows.has(idx + 2))
  return { issues, valid, invalidCount: invalidRows.size }
}
