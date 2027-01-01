
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRight, Check, Plus, UserPlus, X } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import Textarea from '../../components/ui/Textarea'
import { apiJson } from '../../services/api/client'
import './HomePage.css'

type Workspace = { id: string; name: string; description: string; role: 'ADMIN' | 'MEMBER'; allow_member_project_creation: boolean; allow_member_task_creation: boolean }
type Invitation = { id: string; workspace_id: string; workspace_name: string; invited_by_member_id: string; created_at: string }
type Account = { id: string; email: string; name: string; avatar_url: string; bio: string }
type WorkspaceMember = { id: string; name: string; email: string; avatar_url: string; role: 'ADMIN' | 'MEMBER' }

export default function HomePage({ account, workspaces, invitations, onRefresh, onSelectWorkspace }: {
  account: Account
  workspaces: Workspace[]
  invitations: Invitation[]
  onRefresh: () => Promise<void>
  onSelectWorkspace: (workspace: Workspace) => void
}) {
  const [createOpen, setCreateOpen] = useState(false)
  const [workspaceName, setWorkspaceName] = useState('')
  const [description, setDescription] = useState('')
  const [inviteWorkspace, setInviteWorkspace] = useState('')
  const [inviteMemberId, setInviteMemberId] = useState('')
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMember[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const activeInviteWorkspace = inviteWorkspace || workspaces.find((workspace) => workspace.role === 'ADMIN')?.id || ''

  const loadWorkspaceMembers = useCallback(async (): Promise<WorkspaceMember[]> => {
    if (
      !activeInviteWorkspace ||
      !workspaces.some((workspace) => workspace.id === activeInviteWorkspace && workspace.role === 'ADMIN')
    ) {
      return []
    }

    try {
      const result = await apiJson<{ members: WorkspaceMember[] }>(
        `/workspaces/${activeInviteWorkspace}/members`
      )
      return result.members
    } catch {
      return []
    }
  }, [activeInviteWorkspace, workspaces])

  useEffect(() => {
    let active = true

    void loadWorkspaceMembers().then((members) => {
      if (active) setWorkspaceMembers(members)
    })

    return () => {
      active = false
    }
  }, [loadWorkspaceMembers])

  async function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const workspace = await apiJson<Workspace>('/workspaces', { method: 'POST', body: JSON.stringify({ name: workspaceName, description }) })
      await onRefresh(); onSelectWorkspace(workspace); setWorkspaceName(''); setDescription(''); setCreateOpen(false)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not create workspace.') }
    finally { setBusy(false) }
  }

  async function respond(invitationId: string, action: 'accept' | 'decline') {
    setError('')
    try { await apiJson(`/invitations/${invitationId}`, { method: 'PATCH', body: JSON.stringify({ action }) }); await onRefresh() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update invitation.') }
  }

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      await apiJson(`/workspaces/${activeInviteWorkspace}/invitations`, { method: 'POST', body: JSON.stringify({ member_id: inviteMemberId.trim() }) })
      setInviteMemberId('')
      setWorkspaceMembers(await loadWorkspaceMembers())
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not invite member.') }
    finally { setBusy(false) }
  }

  async function setRole(member: WorkspaceMember, role: 'ADMIN' | 'MEMBER') {
    setError('')
    try {
      await apiJson(`/workspaces/${activeInviteWorkspace}/members/${member.id}`, { method: 'PUT', body: JSON.stringify({ role }) })
      setWorkspaceMembers((current) => current.map((item) => item.id === member.id ? { ...item, role } : item))
      setWorkspaceMembers(await loadWorkspaceMembers())
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not change workspace role.') }
  }

  async function updateWorkspace(workspace: Workspace, patch: Partial<Workspace>) {
    setError('')
    try {
      await apiJson(`/workspaces/${workspace.id}`, { method: 'PATCH', body: JSON.stringify(patch) })
      await onRefresh()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update workspace settings.') }
  }

  async function leave(workspace: Workspace) {
    if (!window.confirm(`Leave ${workspace.name}? You will lose access to its projects, tasks, and conversations.`)) return
    let transferTo = ''
    if (workspace.role === 'ADMIN') {
      transferTo = window.prompt('If you are the last administrator, enter another workspace member ID to promote before leaving. Otherwise leave this blank.')?.trim() ?? ''
    }
    setError('')
    try {
      await apiJson(`/workspaces/${workspace.id}/leave`, { method: 'POST', body: JSON.stringify({ transfer_to_member_id: transferTo }) })
      if (localStorage.getItem('forge.workspaceId') === workspace.id) { localStorage.removeItem('forge.workspaceId') }
      await onRefresh()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not leave workspace.') }
  }

  async function deleteWorkspace(workspace: Workspace) {
    if (!window.confirm(`Delete workspace "${workspace.name}"? This deletes its projects and workspace data and cannot be undone.`)) return
    const confirmed = window.prompt('Type DELETE_WORKSPACE to confirm')
    if (confirmed !== 'DELETE_WORKSPACE') return
    setError('')
    try {
      await apiJson(`/workspaces/${workspace.id}`, { method: 'DELETE', body: JSON.stringify({ confirm: 'DELETE_WORKSPACE' }) })
      await onRefresh()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not delete workspace.') }
  }

  async function transferWorkspace(workspace: Workspace) {
    const target = window.prompt('Enter the member ID that should become the workspace owner')?.trim()
    if (!target || !window.confirm(`Transfer workspace ownership to ${target}?`)) return
    setError('')
    try {
      await apiJson(`/workspaces/${workspace.id}/transfer-owner`, { method: 'POST', body: JSON.stringify({ new_owner_member_id: target, confirm: 'TRANSFER_OWNER' }) })
      await onRefresh()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not transfer workspace ownership.') }
  }

  async function removeMember(member: WorkspaceMember) {
    if (!window.confirm(`Remove ${member.name} from this workspace?`)) return
    setError('')
    try {
      await apiJson(`/workspaces/${activeInviteWorkspace}/members/${member.id}`, { method: 'DELETE' })
      setWorkspaceMembers((current) => current.filter((item) => item.id !== member.id))
      setWorkspaceMembers(await loadWorkspaceMembers())
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not remove member.') }
  }

  return (
    <div className="page-content home-page">
      <div className="page-intro home-intro">
        <div>
          <span className="eyebrow">YOUR FORGE HOME</span>
          <h1>Welcome, {account.name}</h1>
          <p>Manage your profile and choose a workspace to continue.</p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => { window.location.href = '/profile' }}>Profile & settings</Button>
      </div>
      {error && <p className="auth-error" role="alert">{error}</p>}

      <section className="home-section">
        <div className="section-heading"><h2>Your workspaces</h2><Button size="sm" onClick={() => { setError(''); setCreateOpen((value) => !value) }}><Plus size={15} /> Create workspace</Button></div>
        {createOpen && <form className="workspace-create-form" onSubmit={(event) => void createWorkspace(event)}>
          <Input label="Workspace name" value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} maxLength={120} required />
          <Textarea label="Description (optional)" value={description} onChange={(event) => setDescription(event.target.value)} rows={3} />
          <Button type="submit" disabled={busy}>{busy ? 'Creating…' : 'Create workspace'}</Button>
        </form>}
        {workspaces.length === 0 && <div className="home-empty"><strong>No workspaces yet</strong><span>Create one or accept an invitation to get started.</span></div>}
        <div className="workspace-card-list">
          {workspaces.map((workspace) => <article className="workspace-card" key={workspace.id}>
            <div className="workspace-card-main"><span className="workspace-avatar">{workspace.name.slice(0, 1).toUpperCase()}</span><div><h3>{workspace.name}</h3><p>{workspace.description || 'No description'}</p><span className="workspace-role">{workspace.role === 'ADMIN' ? 'Workspace administrator' : 'Member'}</span></div></div>
            <div className="workspace-card-actions">
              <Button size="sm" onClick={() => onSelectWorkspace(workspace)}>Open workspace <ArrowRight size={14} /></Button>
              <Button variant="ghost" size="sm" onClick={() => void leave(workspace)}>Leave</Button>
              {workspace.role === 'ADMIN' && <><Button variant="ghost" size="sm" onClick={() => void transferWorkspace(workspace)}>Transfer ownership</Button><Button variant="danger" size="sm" onClick={() => void deleteWorkspace(workspace)}>Delete workspace</Button></>}
            </div>
            {workspace.role === 'ADMIN' && <div className="workspace-permissions">
              <label><input type="checkbox" checked={workspace.allow_member_project_creation} onChange={(event) => void updateWorkspace(workspace, { allow_member_project_creation: event.target.checked })} /> Members can create projects</label>
              <label><input type="checkbox" checked={workspace.allow_member_task_creation} onChange={(event) => void updateWorkspace(workspace, { allow_member_task_creation: event.target.checked })} /> Members can create tasks</label>
            </div>}
          </article>)}
        </div>
      </section>

      <section className="home-section">
        <div className="section-heading"><h2>Invitations</h2><span>{invitations.length} pending</span></div>
        {invitations.length === 0 ? <div className="home-empty"><strong>No pending invitations</strong><span>Workspace invites addressed to your member ID will appear here.</span></div> : invitations.map((invitation) => <article className="invitation-row" key={invitation.id}>
          <div><UserPlus size={18} /><div><strong>{invitation.workspace_name}</strong><span>Invited by {invitation.invited_by_member_id}</span></div></div>
          <div><Button size="sm" onClick={() => void respond(invitation.id, 'accept')}><Check size={14} /> Accept</Button><Button variant="secondary" size="sm" onClick={() => void respond(invitation.id, 'decline')}><X size={14} /> Decline</Button></div>
        </article>)}
      </section>

      {workspaces.some((workspace) => workspace.role === 'ADMIN') && <section className="home-section">
        <div className="section-heading"><h2>Invite a member</h2><span>{workspaces.find((workspace) => workspace.id === activeInviteWorkspace)?.name || 'Workspace administrator'}</span></div>
        <form className="workspace-invite-form" onSubmit={(event) => void invite(event)}>
          <label className="field-label" htmlFor="invite-workspace">Workspace</label>
          <select id="invite-workspace" value={activeInviteWorkspace} onChange={(event) => setInviteWorkspace(event.target.value)}>
            {workspaces.filter((workspace) => workspace.role === 'ADMIN').map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}
          </select>
          <Input label="Forge member ID" placeholder="FRG-XXXXXXXX" value={inviteMemberId} onChange={(event) => setInviteMemberId(event.target.value)} required />
          <Button type="submit" disabled={busy || !inviteMemberId.trim()}><UserPlus size={14} /> Send invitation</Button>
        </form>
        <div className="workspace-members-list">
          {workspaceMembers.map((member) => <div className="workspace-member-row" key={member.id}>
            <div className="workspace-member-avatar">{member.name.slice(0, 1).toUpperCase()}</div>
            <div className="workspace-member-copy"><NavLink to={`/profiles/${encodeURIComponent(member.id)}`}><strong>{member.name}</strong></NavLink><span>{member.id} · {member.email}</span></div>
            <span className="workspace-role">{member.role === 'ADMIN' ? 'Administrator' : 'Member'}</span>
            {member.id !== account.id && <><Button variant="ghost" size="sm" onClick={() => void setRole(member, member.role === 'ADMIN' ? 'MEMBER' : 'ADMIN')}>{member.role === 'ADMIN' ? 'Demote' : 'Promote'}</Button><Button variant="danger" size="sm" onClick={() => void removeMember(member)}>Remove</Button></>}
          </div>)}
        </div>
      </section>}
    </div>
  )
}
