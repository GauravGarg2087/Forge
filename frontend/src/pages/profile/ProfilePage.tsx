import { useState } from 'react'
import type { FormEvent } from 'react'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import Textarea from '../../components/ui/Textarea'
import { apiJson } from '../../services/api/client'

type Account = { id: string; email: string; name: string; avatar_url: string; bio: string }

export default function ProfilePage({ account, onUpdated, onLogout }: { account: Account; onUpdated: (account: Account) => void; onLogout: () => void }) {
  const [name, setName] = useState(account.name)
  const [bio, setBio] = useState(account.bio)
  const [avatarURL, setAvatarURL] = useState(account.avatar_url)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [passwordSaved, setPasswordSaved] = useState(false)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(''); setSaved(false)
    try {
      const updated = await apiJson<Account>('/auth/profile', { method: 'PATCH', body: JSON.stringify({ name, bio, avatar_url: avatarURL }) })
      onUpdated({ ...account, ...updated }); setSaved(true)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save profile.') }
    finally { setBusy(false) }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPasswordError(''); setPasswordSaved(false)
    try {
      await apiJson('/auth/password', { method: 'PATCH', body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }) })
      setPasswordSaved(true); setCurrentPassword(''); setNewPassword('')
    } catch (reason) { setPasswordError(reason instanceof Error ? reason.message : 'Could not change password.') }
  }

  return <div className="page-content profile-page">
    <div className="page-intro"><div><span className="eyebrow">ACCOUNT</span><h1>Your profile</h1><p>Manage the information visible to people in your workspaces.</p></div><Button variant="secondary" size="sm" onClick={onLogout}>Sign out</Button></div>
    <section className="profile-card">
      <div className="profile-heading"><div className="profile-avatar">{account.avatar_url ? <img src={account.avatar_url} alt="" /> : account.name.slice(0, 1).toUpperCase()}</div><div><h2>{account.name}</h2><span>{account.id}</span></div></div>
      <form className="profile-form" onSubmit={(event) => void save(event)}>
        <Input label="Name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required />
        <Input label="Profile picture URL (HTTPS)" value={avatarURL} onChange={(event) => setAvatarURL(event.target.value)} maxLength={2048} placeholder="https://…" />
        <Textarea label="About" value={bio} onChange={(event) => setBio(event.target.value)} rows={5} maxLength={1000} />
        <div className="profile-readonly"><span>Email</span><strong>{account.email}</strong><span>Member ID</span><strong>{account.id}</strong></div>
        {error && <p className="auth-error" role="alert">{error}</p>}{saved && <p className="auth-notice" role="status">Profile saved.</p>}
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</Button>
      </form>
      <h3>Password</h3>
        <form className="profile-form" onSubmit={(event) => void changePassword(event)}>
          <Input label="Current password" type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required />
          <Input label="New password" type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={12} maxLength={72} required />
          {passwordError && <p className="auth-error" role="alert">{passwordError}</p>}
          {passwordSaved && <p className="auth-notice" role="status">Password changed.</p>}
          <Button type="submit" variant="secondary">Change password</Button>
        </form>
    </section>
  </div>
}
