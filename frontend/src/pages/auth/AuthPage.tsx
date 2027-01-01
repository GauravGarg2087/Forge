import { useState } from 'react'
import type { FormEvent } from 'react'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import { apiJson } from '../../services/api/client'
import './AuthPage.css'

type Account = { id: string; email: string; name: string; avatar_url: string; bio: string }

export default function AuthPage({ onAuthenticated }: { onAuthenticated: (account: Account) => void }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (mode === 'signup') {
        await apiJson('/auth/signup', { method: 'POST', body: JSON.stringify({ name, email, password }) })
        setMode('login')
        setPassword('')
        setNotice('Account created. Sign in to continue.')
      } else {
        const result = await apiJson<{ member: Account }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) })
        onAuthenticated(result.member)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Authentication failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="brand"><div className="brand-mark">F</div><span>forge</span></div>
        <span className="eyebrow">DEVELOPER WORKSPACE</span>
        <h1>{mode === 'login' ? 'Welcome back' : 'Create your Forge account'}</h1>
        <p>{mode === 'login' ? 'Sign in to continue to your workspaces.' : 'Join your team and keep projects, tasks, and conversations together.'}</p>
        <form className="auth-form" onSubmit={(event) => void submit(event)}>
          {mode === 'signup' && <Input label="Name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} />}
          <Input label="Email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={255} />
          <Input label="Password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(event) => setPassword(event.target.value)} required minLength={mode === 'signup' ? 12 : 1} maxLength={72} hint={mode === 'signup' ? 'Use at least 12 characters.' : undefined} />
          {notice && <p className="auth-notice" role="status">{notice}</p>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          <Button type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</Button>
        </form>
        <button className="auth-mode-switch" type="button" onClick={() => { setError(''); setNotice(''); setPassword(''); setMode(mode === 'login' ? 'signup' : 'login') }}>
          {mode === 'login' ? 'New to Forge? Sign up' : 'Already registered? Sign in'}
        </button>
      </section>
    </main>
  )
}
