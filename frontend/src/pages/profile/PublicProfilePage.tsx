import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { apiJson } from '../../services/api/client'

type PublicProfile = { id: string; name: string; avatar_url: string; bio: string }

export default function PublicProfilePage() {
  const { memberId } = useParams()
  const [profile, setProfile] = useState<PublicProfile | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    apiJson<PublicProfile>(`/profiles/${encodeURIComponent(memberId || '')}`)
      .then((value) => { if (active) setProfile(value) })
      .catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : 'Could not load profile.') })
    return () => { active = false }
  }, [memberId])

  return <div className="page-content profile-page"><div className="page-intro"><div><span className="eyebrow">FORGE MEMBER</span><h1>Profile</h1></div></div>
    {error && <p className="auth-error" role="alert">{error}</p>}
    {profile && <section className="profile-card"><div className="profile-heading"><div className="profile-avatar">{profile.avatar_url ? <img src={profile.avatar_url} alt="" /> : profile.name.slice(0, 1).toUpperCase()}</div><div><h2>{profile.name}</h2><span>{profile.id}</span></div></div><p>{profile.bio || 'This member has not added an about section.'}</p></section>}
  </div>
}
