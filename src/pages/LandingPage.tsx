import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Lock,
  Shield,
  Sparkles,
  UsersRound,
} from 'lucide-react'
import { Button } from '../components/ui'

const features = [
  {
    title: 'Team formation with constraints',
    body: 'Upload CSV data, validate records, balance CGPA, and lock published teams.',
    icon: UsersRound,
  },
  {
    title: 'Lifecycle tracking',
    body: 'Projects, tasks, milestones, weekly reports, and faculty reviews in one place.',
    icon: CheckCircle2,
  },
  {
    title: 'Explainable project health',
    body: 'Low / medium / high risk with the exact overdue, blocked, and reporting reasons.',
    icon: Shield,
  },
  {
    title: 'Research outcomes',
    body: 'Publications and patents with statuses, documents, and department metrics.',
    icon: Activity,
  },
]

const roles = [
  'Principal',
  'HOD',
  'Mini / Major Coordinators',
  'Faculty Guide',
  'Team Lead',
  'Student',
  'Administrator',
]

export function LandingPage() {
  return (
    <div className="min-h-screen bg-white text-ink-900">
      <header className="sticky top-0 z-20 border-b border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <div className="font-semibold text-navy-900">AutoPM</div>
          <nav className="hidden items-center gap-6 text-sm text-ink-600 md:flex">
            <a href="#features">Features</a>
            <a href="#how">How it works</a>
            <a href="#roles">Roles</a>
            <a href="#ai">AI</a>
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/login">
              <Button variant="ghost">Log in</Button>
            </Link>
            <Link to="/signup">
              <Button>Get started</Button>
            </Link>
          </div>
        </div>
      </header>

      <section className="bg-navy-950 text-white">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-20 lg:grid-cols-2 lg:items-center">
          <div>
            <p className="text-sm font-medium text-teal-400">AI-powered academic project management</p>
            <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">
              From team formation to research outcomes, in one system.
            </h1>
            <p className="mt-4 max-w-xl text-slate-300">
              AutoPM helps engineering institutions form balanced teams, run mini and major projects,
              monitor risk, and record publications without overwriting historical academic cycles.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/signup">
                <Button className="h-11 px-5">
                  Start a demo <ArrowRight size={16} />
                </Button>
              </Link>
              <Link to="/login">
                <Button variant="outline" className="h-11">
                  Use a demo role
                </Button>
              </Link>
            </div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 p-6">
            <div className="text-sm text-slate-300">Project health snapshot</div>
            <div className="mt-4 grid grid-cols-3 gap-3">
              {[
                ['62%', 'Avg progress'],
                ['8', 'Active teams'],
                ['Med', 'Institution risk'],
              ].map(([k, v]) => (
                <div key={v} className="rounded-xl bg-navy-900 p-4">
                  <div className="text-2xl font-semibold">{k}</div>
                  <div className="text-xs text-slate-400">{v}</div>
                </div>
              ))}
            </div>
            <div className="mt-4 rounded-xl bg-navy-900 p-4 text-sm text-slate-300">
              Team Beta is High risk because of a missed milestone and overdue heatmap work.
            </div>
          </div>
        </div>
      </section>

      <section id="features" className="mx-auto max-w-6xl px-4 py-16">
        <h2 className="text-2xl font-semibold text-navy-900">Product overview</h2>
        <p className="mt-2 max-w-2xl text-ink-600">
          Coordinators upload student lists, faculty review weekly work, and leadership sees department-level research
          growth — with role-based access at every step.
        </p>
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {features.map((f) => (
            <div key={f.title} className="rounded-2xl border border-line p-5">
              <f.icon className="text-teal-600" size={20} />
              <h3 className="mt-3 font-semibold">{f.title}</h3>
              <p className="mt-1 text-sm text-ink-600">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="how" className="bg-canvas py-16">
        <div className="mx-auto max-w-6xl px-4">
          <h2 className="text-2xl font-semibold text-navy-900">How AutoPM works</h2>
          <ol className="mt-6 grid gap-4 md:grid-cols-4">
            {[
              'Configure cycle, department, and team rules',
              'Validate CSV/Excel student data',
              'Generate, edit, assign faculty, then publish & lock',
              'Execute tasks, review reports, watch risk and research',
            ].map((step, i) => (
              <li key={step} className="rounded-2xl border border-line bg-white p-5">
                <div className="text-sm font-semibold text-teal-600">Step {i + 1}</div>
                <p className="mt-2 text-sm">{step}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="roles" className="mx-auto max-w-6xl px-4 py-16">
        <h2 className="text-2xl font-semibold text-navy-900">Role-based management</h2>
        <div className="mt-6 flex flex-wrap gap-2">
          {roles.map((r) => (
            <span key={r} className="rounded-full border border-line bg-white px-3 py-1 text-sm">
              {r}
            </span>
          ))}
        </div>
        <p className="mt-4 max-w-3xl text-sm text-ink-600">
          Students see their work. Coordinators form teams. HODs watch faculty load. Principals compare departments.
          Administrators manage users, cycles, and audit logs.
        </p>
      </section>

      <section id="ai" className="bg-navy-900 py-16 text-white">
        <div className="mx-auto max-w-6xl px-4">
          <div className="flex items-center gap-2 text-teal-400">
            <Sparkles size={18} /> AI and predictive analytics
          </div>
          <h2 className="mt-3 text-2xl font-semibold">Mock AI assistance for planning, reports, and summaries</h2>
          <p className="mt-3 max-w-2xl text-slate-300">
            AutoPM ships with realistic mock AI responses for project plans, task suggestions, weekly reports, abstracts,
            and meeting minutes — ready for a live model later without changing the workflow.
          </p>
        </div>
      </section>

      <section className="px-4 py-16">
        <div className="mx-auto max-w-6xl rounded-3xl bg-teal-50 px-6 py-12 text-center">
          <Lock className="mx-auto text-teal-700" />
          <h2 className="mt-3 text-2xl font-semibold text-navy-900">Ready to run a project cycle?</h2>
          <p className="mt-2 text-ink-600">Log in with a demo role or create an account. Published teams stay locked.</p>
          <Link to="/login" className="mt-6 inline-block">
            <Button className="h-11 px-6">Open AutoPM</Button>
          </Link>
        </div>
      </section>

      <footer className="border-t border-line py-8 text-center text-sm text-ink-400">
        AutoPM · Academic Project Management · Demo data is fictional
      </footer>
    </div>
  )
}
