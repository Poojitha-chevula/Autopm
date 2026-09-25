import { FormEvent, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button, Card, Field, Input } from '../components/ui'
import { useToast } from '../components/Toast'
import { signupLocal } from '../lib/store'
import { isSupabaseConfigured, supabase } from '../lib/supabase'

export function SignupPage() {
  const nav = useNavigate()
  const toast = useToast()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setLoading(true)
    try {
      if (isSupabaseConfigured) {
        if (!supabase) throw new Error('Supabase is not available.')
        const { error } = await supabase.auth.signUp({
          email,
          password,
          // The database trigger creates only student profiles; promotions are admin-only.
          options: { data: { full_name: name } },
        })
        if (error) throw error
        toast.push('Account created. Check your email to confirm your account.')
        nav('/login')
        return
      }
      const local = signupLocal(name, email, password, 'student')
      if (!local.ok) throw new Error(local.error)
      toast.push('Account created')
      nav('/app/dashboard')
    } catch (err) {
      toast.push(err instanceof Error ? err.message : 'Sign up failed', 'err')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="grid min-h-screen place-items-center bg-canvas p-6">
      <Card className="w-full max-w-md">
        <h1 className="text-xl font-semibold">Create an AutoPM account</h1>
        <form className="mt-6 space-y-4" onSubmit={onSubmit}>
          <Field label="Full name">
            <Input value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Password">
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={6} required />
          </Field>
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-ink-600">New accounts are students by default. Administrators manage staff and coordinator roles.</p>
          {!isSupabaseConfigured ? (
            <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
              Running in local demo mode (no Supabase connected): this account and password are stored only in this
              browser, not on a server, and aren't protected the way a real login would be. Don't reuse a real
              password here.
            </p>
          ) : null}
          <Button className="w-full" disabled={loading}>
            {loading ? 'Creating…' : 'Sign up'}
          </Button>
        </form>
        <p className="mt-4 text-sm text-ink-600">
          Already registered?{' '}
          <Link className="text-teal-700" to="/login">
            Log in
          </Link>
        </p>
      </Card>
    </div>
  )
}
