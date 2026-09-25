import { FormEvent, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Button, Card, Field, Input } from '../components/ui'
import { useToast } from '../components/Toast'
import { loginLocal } from '../lib/store'
import { DEMO_ACCOUNTS } from '../lib/seed'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

export function LoginPage() {
  const nav = useNavigate()
  const loc = useLocation()
  const toast = useToast()
  const [email, setEmail] = useState('major@autopm.edu')
  const [password, setPassword] = useState('Demo@123')
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setLoading(true)
    try {
      if (isSupabaseConfigured) {
        if (!supabase) throw new Error('Supabase is not available.')
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
      } else {
        const local = loginLocal(email, password)
        if (!local.ok) throw new Error(local.error)
      }
      toast.push(isSupabaseConfigured ? 'Signed in' : 'Signed in to local demonstration')
      const to = (loc.state as { from?: string } | null)?.from ?? '/app/dashboard'
      nav(to)
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Login failed', 'err')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-navy-950 p-10 text-white lg:flex">
        <div className="text-lg font-semibold">AutoPM</div>
        <div>
          <h2 className="text-3xl font-semibold">Coordinate academic projects with role-aware control.</h2>
          <p className="mt-3 max-w-md text-slate-300">
            Demo password for every seeded account is Demo@123. Data is fictional.
          </p>
        </div>
        <p className="text-sm text-slate-500">Nexus Institute of Technology · demonstration tenant</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <Card className="w-full max-w-md">
          <h1 className="text-xl font-semibold">Sign in</h1>
          <p className="mt-1 text-sm text-ink-600">Use a demo role or your institution account.</p>
          <form className="mt-6 space-y-4" onSubmit={onSubmit}>
            <Field label="Email">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <Field label="Password">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            <Button className="w-full" disabled={loading}>
              {loading ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
          <p className="mt-4 text-sm text-ink-600">
            No account?{' '}
            <Link className="text-teal-700" to="/signup">
              Sign up
            </Link>
          </p>
          <div className="mt-6 border-t border-line pt-4">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-400">Demo accounts</p>
            <div className="mt-2 grid gap-1">
              {DEMO_ACCOUNTS.map((a) => (
                <button
                  key={a.email}
                  type="button"
                  className="flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-50"
                  onClick={() => {
                    setEmail(a.email)
                    setPassword('Demo@123')
                  }}
                >
                  <span>{a.role}</span>
                  <span className="text-ink-400">{a.email}</span>
                </button>
              ))}
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}
