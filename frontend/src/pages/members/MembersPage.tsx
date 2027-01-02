import { useEffect, useMemo, useState } from 'react'
import Input from '../../components/ui/Input'
import { apiJson } from '../../services/api/client'
type Member = { id: string; name: string; role: string }

export default function MembersPage({ workspaceId, workspaceName }: { workspaceId: string; workspaceName: string }) {
  const [members, setMembers] = useState<Member[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!workspaceId) { setLoading(false); setError('No workspace selected.'); return }
    let active = true
    setMembers([])
    setLoading(true)
    setError('')
    apiJson<{ members: Member[] }>(
  `/workspaces/${encodeURIComponent(workspaceId)}/members`
)
  .then((data) => {
    if (active) setMembers(data.members ?? [])
  })
  .catch((reason: unknown) => {
    if (active) {
      setError(reason instanceof Error ? reason.message : 'Could not load members.')
    }
  })
  .finally(() => {
    if (active) setLoading(false)
  })

return () => {
  active = false
}
}, [workspaceId])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return members
    return members.filter((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
  }, [members, query])

  return (
    <div className="page-content">
      <h1>{workspaceName}</h1>
      <p>{members.length} members</p>
      <Input aria-label="Search members" placeholder="Search by name or ID" value={query} onChange={(e) => setQuery(e.target.value)} />
      {loading && <p>Loading members...</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && filtered.length === 0 && <p>No members found.</p>}
      <ul>
        {filtered.map((m) => (
          <li key={m.id}>
            <strong>{m.name}</strong> <span>{m.id}</span> <span>{m.role}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
