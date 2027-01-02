import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, ExternalLink, FolderKanban, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import Modal from '../../components/ui/Modal'
import Textarea from '../../components/ui/Textarea'
import { apiFetch } from '../../services/api/client'
import './ProjectsPage.css'

type Project = {
  id: string
  name: string
  key: string
  description: string
  lead_id: string
  github_repo: string
  status: string
  created_at: string
  task_count: number
}

type Task = {
  id: string
  task_key: string
  title: string
  status: string
  priority: string
}

type ProjectListResponse = { projects: Project[] }
type TaskListResponse = { tasks: Task[] }

function suggestedKey(name: string) {
  return name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10)
}

function githubRepositoryHref(repository: string) {
  const value = repository.trim()
  if (!value) return ''
  const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `https://github.com/${value}`
  try {
    const url = new URL(candidate)
    if (url.hostname.toLowerCase() !== 'github.com') return ''
    const path = url.pathname.replace(/\/+$/, '').replace(/\.git$/i, '')
    const segments = path.split('/').filter(Boolean)
    if (segments.length !== 2) return ''
    return `https://github.com/${segments.map(encodeURIComponent).join('/')}`
  } catch {
    return ''
  }
}

function ProjectsPage() {
  const { projectId } = useParams()
  const navigate = useNavigate()
  const [projects, setProjects] = useState<Project[]>([])
  const [project, setProject] = useState<Project | null>(null)
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')
  const [name, setName] = useState('')
  const [key, setKey] = useState('')
  const [keyEdited, setKeyEdited] = useState(false)
  const [description, setDescription] = useState('')
  const [githubRepo, setGithubRepo] = useState('')
  const [leadId, setLeadId] = useState('')
  const [integrationOpen, setIntegrationOpen] = useState(false)
  const [integrationSaving, setIntegrationSaving] = useState(false)
  const [integrationError, setIntegrationError] = useState('')
  const [integration, setIntegration] = useState<{ github_repository: string; ai_enabled: boolean; groq_model: string; github_token_configured: boolean; webhook_secret_configured: boolean; groq_api_key_configured: boolean } | null>(null)
  const [githubToken, setGithubToken] = useState('')
  const [webhookSecret, setWebhookSecret] = useState('')
  const [groqApiKey, setGroqApiKey] = useState('')
  const [groqModel, setGroqModel] = useState('openai/gpt-oss-20b')
  const [integrationAiEnabled, setIntegrationAiEnabled] = useState(false)
  const [workspaceRole, setWorkspaceRole] = useState<'ADMIN' | 'MEMBER'>('MEMBER')
  const [workspaceMembers, setWorkspaceMembers] = useState<{ id: string; name: string; email: string; role: 'ADMIN' | 'MEMBER' }[]>([])
  const [memberships, setMemberships] = useState<{ member_id: string; role: string; joined_at: string }[]>([])
  const [selectedAdminMemberId, setSelectedAdminMemberId] = useState('')
  const [membershipError, setMembershipError] = useState('')
  const [editOpen, setEditOpen] = useState(false)
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState('')
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  async function loadData() {
    setLoading(true)
    setError('')

    try {
      if (projectId) {
        const [projectResponse, taskResponse] = await Promise.all([
          apiFetch(`/projects/${projectId}`),
          apiFetch(`/tasks?project_id=${encodeURIComponent(projectId)}`),
        ])
        if (!projectResponse.ok) {
          throw new Error((await projectResponse.text()) || 'Unable to load project.')
        }
        if (!taskResponse.ok) {
          throw new Error((await taskResponse.text()) || 'Unable to load project tasks.')
        }
        const [projectData, taskData] = await Promise.all([
          projectResponse.json() as Promise<Project>,
          taskResponse.json() as Promise<TaskListResponse>,
        ])
        setProject(projectData)
        setTasks(Array.isArray(taskData.tasks) ? taskData.tasks : [])
        void loadMemberships(projectId)
        void loadIntegration(projectId)
      } else {
        const response = await apiFetch('/projects')
        if (!response.ok) {
          throw new Error((await response.text()) || 'Unable to load projects.')
        }
        const data = (await response.json()) as ProjectListResponse
        setProjects(Array.isArray(data.projects) ? data.projects : [])
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load projects.')
    } finally {
      setLoading(false)
    }
  }

  async function loadIntegration(projectId: string) {
    const response = await apiFetch(`/projects/${projectId}/integration`)
    if (!response.ok) return
    const data = await response.json() as { github_repository: string; ai_enabled: boolean; groq_model: string; github_token_configured: boolean; webhook_secret_configured: boolean; groq_api_key_configured: boolean }
    setIntegration(data)
    setGroqModel(data.groq_model)
    setIntegrationAiEnabled(data.ai_enabled)
  }

  async function loadMemberships(projectId: string) {
    setMembershipError('')
    try {
      const workspaceId = localStorage.getItem('forge.workspaceId')
      if (!workspaceId) return
      const [workspaceResponse, memberResponse, membershipResponse] = await Promise.all([
        apiFetch('/workspaces'),
        apiFetch(`/workspaces/${encodeURIComponent(workspaceId)}/members`),
        apiFetch(`/projects/${encodeURIComponent(projectId)}/memberships`),
      ])
      if (workspaceResponse.ok) {
        const data = await workspaceResponse.json() as { workspaces: { id: string; role: 'ADMIN' | 'MEMBER' }[] }
        setWorkspaceRole(data.workspaces.find((workspace) => workspace.id === workspaceId)?.role ?? 'MEMBER')
      }
      if (memberResponse.ok) {
        const data = await memberResponse.json() as { members: typeof workspaceMembers }
        setWorkspaceMembers(Array.isArray(data.members) ? data.members : [])
      }
      if (!membershipResponse.ok) {
        throw new Error((await membershipResponse.text()) || 'Unable to load project administrators.')
      }
      const data = await membershipResponse.json() as { memberships: typeof memberships }
      setMemberships(Array.isArray(data.memberships) ? data.memberships : [])
    } catch (reason) {
      setMembershipError(reason instanceof Error ? reason.message : 'Unable to load project administrators.')
    }
  }

  useEffect(() => {
    let cancelled = false

    async function fetchData() {
      try {
        if (projectId) {
          const [projectResponse, taskResponse] = await Promise.all([
            apiFetch(`/projects/${projectId}`),
            apiFetch(`/tasks?project_id=${encodeURIComponent(projectId)}`),
          ])
          if (!projectResponse.ok) {
            throw new Error((await projectResponse.text()) || 'Unable to load project.')
          }
          if (!taskResponse.ok) {
            throw new Error((await taskResponse.text()) || 'Unable to load project tasks.')
          }
          const [projectData, taskData] = await Promise.all([
            projectResponse.json() as Promise<Project>,
            taskResponse.json() as Promise<TaskListResponse>,
          ])
          if (!cancelled) {
            setProject(projectData)
            setTasks(Array.isArray(taskData.tasks) ? taskData.tasks : [])
            void loadMemberships(projectId)
            void loadIntegration(projectId)
          }
        } else {
          const response = await apiFetch('/projects')
          if (!response.ok) {
            throw new Error((await response.text()) || 'Unable to load projects.')
          }
          const data = (await response.json()) as ProjectListResponse
          if (!cancelled) setProjects(Array.isArray(data.projects) ? data.projects : [])
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load projects.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void fetchData()
    return () => {
      cancelled = true
    }
  }, [projectId])

  async function handleCreateProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setCreating(true)
    setCreateError('')

    try {
      const response = await apiFetch('/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          key: key.trim().toUpperCase(),
          description: description.trim(),
          github_repo: githubRepo.trim(),
        }),
      })
      if (!response.ok) {
        throw new Error((await response.text()) || `Request failed (${response.status})`)
      }

      const created = (await response.json()) as Project
      setCreateOpen(false)
      setName('')
      setKey('')
      setKeyEdited(false)
      setDescription('')
      setGithubRepo('')
      navigate(`/projects/${created.id}`)
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to create project.')
    } finally {
      setCreating(false)
    }
  }

  function openIntegration() {
    setIntegrationError('')
    setGithubRepo(project?.github_repo || integration?.github_repository || '')
    setGroqModel(integration?.groq_model || 'openai/gpt-oss-20b')
    setIntegrationAiEnabled(integration?.ai_enabled || false)
    setIntegrationOpen(true)
  }

  function openCreate() {
    setCreateError('')
    setCreateOpen(true)
  }

  async function saveIntegration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!projectId) return
    setIntegrationSaving(true)
    setIntegrationError('')
    try {
      const response = await apiFetch(`/projects/${projectId}/integration`, {
        method: 'PUT',
        body: JSON.stringify({
          github_repository: githubRepo.trim(),
          ai_enabled: integrationAiEnabled,
          groq_model: groqModel,
          github_token: githubToken,
          webhook_secret: webhookSecret,
          groq_api_key: groqApiKey,
        }),
      })
      if (!response.ok) throw new Error((await response.text()) || 'Could not save project integration')
      const saved = await response.json() as { github_repository: string; ai_enabled: boolean; groq_model: string; github_token_configured: boolean; webhook_secret_configured: boolean; groq_api_key_configured: boolean }
      setIntegration(saved)
      setProject((current) => current ? { ...current, github_repo: saved.github_repository } : current)
      setGithubToken(''); setWebhookSecret(''); setGroqApiKey(''); setIntegrationOpen(false)
    } catch (reason) {
      setIntegrationError(reason instanceof Error ? reason.message : 'Could not save project integration')
    } finally { setIntegrationSaving(false) }
  }

  async function setProjectAdmin(memberId: string, role: 'PROJECT_ADMIN' | 'NONE') {
    if (!projectId || !memberId) return
    setMembershipError('')
    try {
      const membershipUrl = role === 'NONE'
        ? `/projects/${encodeURIComponent(projectId)}/memberships?member_id=${encodeURIComponent(memberId)}`
        : `/projects/${encodeURIComponent(projectId)}/memberships`
      const response = await apiFetch(membershipUrl, {
        method: role === 'NONE' ? 'DELETE' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: role === 'NONE' ? undefined : JSON.stringify({ member_id: memberId, role }),
      })
      if (!response.ok) {
        throw new Error((await response.text()) || 'Could not update project administrator.')
      }
      setSelectedAdminMemberId('')
      await loadMemberships(projectId)
    } catch (reason) {
      setMembershipError(reason instanceof Error ? reason.message : 'Could not update project administrator.')
    }
  }

  function openEditProject() {
    if (!project) return
    setName(project.name)
    setKey(project.key)
    setKeyEdited(true)
    setDescription(project.description)
    setGithubRepo(project.github_repo)
    setLeadId(project.lead_id)
    setEditError('')
    setEditOpen(true)
  }

  async function saveProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!projectId) return
    setEditSaving(true)
    setEditError('')
    try {
      const response = await apiFetch(`/projects/${encodeURIComponent(projectId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          key: key.trim().toUpperCase(),
          description: description.trim(),
          github_repo: githubRepo.trim(),
          lead_id: leadId.trim(),
        }),
      })
      if (!response.ok) throw new Error((await response.text()) || 'Could not save project.')
      const updated = await response.json() as Project
      setProject(updated)
      setEditOpen(false)
      await loadData()
    } catch (reason) {
      setEditError(reason instanceof Error ? reason.message : 'Could not save project.')
    } finally { setEditSaving(false) }
  }

  async function deleteProject() {
    if (!projectId || deleteConfirmation.trim() !== project?.key) return
    setDeleting(true)
    setDeleteError('')
    try {
      const response = await apiFetch(`/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' })
      if (!response.ok) throw new Error((await response.text()) || 'Could not delete project.')
      setDeleteOpen(false)
      setDeleteConfirmation('')
      navigate('/projects', { replace: true })
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : 'Could not delete project.')
    } finally { setDeleting(false) }
  }

  if (projectId) {
    return (
      <div className="page-content">
        <Link className="projects-back-link" to="/projects">
          <ArrowLeft size={15} /> All projects
        </Link>

        {loading && <section className="project-state">Loading project...</section>}
        {error && <section className="project-state project-state-error" role="alert">{error}</section>}
        {!loading && !error && project && (
          <>
            <div className="page-intro project-detail-intro">
              <div>
                <span className="eyebrow">PROJECT · {project.key}</span>
                <h1>{project.name}</h1>
                <p>{project.description || 'No project description yet.'}</p>
              </div>
              <div className="project-header-actions">
                {workspaceRole === 'ADMIN' && <>
                  <Button variant="secondary" size="sm" onClick={openEditProject}><Pencil size={14} /> Edit project</Button>
                  <Button variant="danger" size="sm" onClick={() => { setDeleteConfirmation(''); setDeleteError(''); setDeleteOpen(true) }}><Trash2 size={14} /> Delete project</Button>
                </>}
                <span className={`project-status project-status-${project.status.toLowerCase()}`}>
                  {project.status === 'ACTIVE' ? 'Active' : 'Archived'}
                </span>
              </div>
            </div>

            <div className="project-detail-grid">
              <section className="project-detail-card">
                <span className="project-card-label">TASKS</span>
                <strong>{project.task_count}</strong>
                <span className="project-card-caption">tracked in this project</span>
              </section>
              <section className="project-detail-card">
                <span className="project-card-label">PROJECT KEY</span>
                <strong className="project-key-value">{project.key}</strong>
                <span className="project-card-caption">used to identify project work</span>
              </section>
              <section className="project-detail-card project-repo-card">
                <span className="project-card-label">GITHUB REPOSITORY</span>
                {project.github_repo ? (
                  githubRepositoryHref(project.github_repo) ? <a href={githubRepositoryHref(project.github_repo)} target="_blank" rel="noopener noreferrer">
                    {project.github_repo.replace(/^https?:\/\//i, '').replace(/\/+$/, '').replace(/\.git$/i, '')}
                    <ExternalLink size={14} />
                  </a> : <strong className="project-repo-empty">{project.github_repo}</strong>
                ) : (
                  <strong className="project-repo-empty">Not connected</strong>
                )}
                <span className="project-card-caption">repository integration</span>
              </section>
            </div>

            <div className="project-tasks-heading">
              <div>
                <h2>Project tasks</h2>
                <span>{tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}</span>
              </div>
              <Button variant="secondary" size="sm" onClick={() => void loadData()} disabled={loading}>
                <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
              </Button>
            </div>

            {tasks.length === 0 ? (
              <section className="project-state project-empty-tasks">
                <FolderKanban size={22} />
                <strong>No tasks in this project yet</strong>
                <p>Create a task from the Tasks page to get work moving.</p>
                <Link className="project-inline-link" to={`/tasks?project_id=${project.id}`}>Create a task <span>→</span></Link>
              </section>
            ) : (
              <div className="project-task-list">
                {tasks.map((task) => (
                  <div className="project-task-row" key={task.id}>
                    <span className="project-task-key">{task.task_key}</span>
                    <strong>{task.title}</strong>
                    <span className={`project-task-status status-${task.status.toLowerCase()}`}>{task.status.replaceAll('_', ' ')}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="project-integration-section">
              <div className="project-tasks-heading">
                <div><h2>GitHub &amp; Groq AI review</h2><span>{integration?.ai_enabled ? 'AI enabled' : 'AI disabled'}</span></div>
                <Button variant="secondary" size="sm" onClick={openIntegration}>Configure integration</Button>
              </div>
              <div className="project-integration-card">
                <strong>{integration?.github_repository || project.github_repo || 'No GitHub repository configured'}</strong>
                <p>GitHub token: {integration?.github_token_configured ? 'Configured' : 'Not configured'} · Webhook secret: {integration?.webhook_secret_configured ? 'Configured' : 'Not configured'} · Groq key: {integration?.groq_api_key_configured ? 'Configured' : 'Not configured'}</p>
              </div>
            </div>

            <div className="project-membership-section">
              <div className="project-tasks-heading">
                <div><h2>Project administrators</h2><span>{memberships.filter((membership) => membership.role === 'PROJECT_ADMIN').length} assigned</span></div>
              </div>
              {membershipError && <p className="create-task-error" role="alert">{membershipError}</p>}
              {workspaceRole === 'ADMIN' && <div className="create-task-form">
                <label className="field-label" htmlFor="project-admin-member">Appoint workspace member</label>
                <select id="project-admin-member" className="field-input" value={selectedAdminMemberId} onChange={(event) => setSelectedAdminMemberId(event.target.value)}>
                  <option value="">Select a member</option>
                  {workspaceMembers.map((member) => <option key={member.id} value={member.id}>{member.name} · {member.id}</option>)}
                </select>
                <Button size="sm" disabled={!selectedAdminMemberId} onClick={() => void setProjectAdmin(selectedAdminMemberId, 'PROJECT_ADMIN')}>Appoint as project admin</Button>
              </div>}
              <div className="project-task-list">
                {memberships.filter((membership) => membership.role === 'PROJECT_ADMIN').map((membership) => {
                  const member = workspaceMembers.find((item) => item.id === membership.member_id)
                  return <div className="project-task-row" key={membership.member_id}><strong>{member?.name || 'Workspace member'}</strong><span>{membership.member_id}</span>{workspaceRole === 'ADMIN' && <Button variant="danger" size="sm" onClick={() => void setProjectAdmin(membership.member_id, 'NONE')}>Remove</Button>}</div>
                })}
                {!membershipError && memberships.filter((membership) => membership.role === 'PROJECT_ADMIN').length === 0 && <section className="project-state">No project administrators assigned.</section>}
              </div>
            </div>

            <Modal open={editOpen} title="Edit project" description="Update project details. Repository integration credentials remain unchanged." onClose={() => { if (!editSaving) setEditOpen(false) }} footer={<>
              <Button variant="secondary" size="sm" onClick={() => setEditOpen(false)} disabled={editSaving}>Cancel</Button>
              <Button size="sm" type="submit" form="edit-project-form" disabled={editSaving || !name.trim() || !key.trim()}>{editSaving ? 'Saving…' : 'Save project'}</Button>
            </>}>
              <form id="edit-project-form" className="create-task-form" onSubmit={(event) => void saveProject(event)}>
                <Input label="Project name" value={name} onChange={(event) => setName(event.target.value)} required maxLength={150} />
                <Input label="Project key" hint="2-10 letters or digits; must start with a letter." value={key} onChange={(event) => setKey(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))} required maxLength={10} />
                <Textarea label="Description" value={description} onChange={(event) => setDescription(event.target.value)} rows={3} />
                <Input label="Project lead member ID" value={leadId} onChange={(event) => setLeadId(event.target.value)} maxLength={100} />
                <Input label="GitHub repository" placeholder="https://github.com/org/repository" type="url" value={githubRepo} onChange={(event) => setGithubRepo(event.target.value)} />
                {editError && <p className="create-task-error" role="alert">{editError}</p>}
              </form>
            </Modal>

            <Modal open={deleteOpen} title="Delete project?" description="This permanently deletes the project and its project-owned records, including tasks, memberships, integrations, and review history." onClose={() => { if (!deleting) setDeleteOpen(false) }} footer={<>
              <Button variant="secondary" size="sm" onClick={() => setDeleteOpen(false)} disabled={deleting}>Keep project</Button>
              <Button variant="danger" size="sm" onClick={() => void deleteProject()} disabled={deleting || deleteConfirmation.trim() !== project.key}>{deleting ? 'Deleting…' : 'Delete permanently'}</Button>
            </>}>
              <p>This action cannot be undone. Enter <strong>{project.key}</strong> to confirm.</p>
              <Input label="Project key confirmation" value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} autoFocus />
              {deleteError && <p className="create-task-error" role="alert">{deleteError}</p>}
            </Modal>

            <Modal open={integrationOpen} title="Project GitHub & AI settings" description="Configure automatic pull-request reviews. Secrets are stored encrypted and never returned to the browser." onClose={() => { if (!integrationSaving) setIntegrationOpen(false) }} footer={<>
              <Button variant="secondary" size="sm" onClick={() => setIntegrationOpen(false)} disabled={integrationSaving}>Cancel</Button>
              <Button size="sm" type="submit" form="project-integration-form" disabled={integrationSaving}>Save settings</Button>
            </>}>
              <form id="project-integration-form" className="create-task-form" onSubmit={(event) => void saveIntegration(event)}>
                <Input label="GitHub repository" placeholder="owner/repository or https://github.com/owner/repository" value={githubRepo} onChange={(event) => setGithubRepo(event.target.value)} />
                <label className="integration-checkbox"><input type="checkbox" checked={integrationAiEnabled} onChange={(event) => setIntegrationAiEnabled(event.target.checked)} /> Enable automatic Groq pull-request reviews</label>
                <Input label="Groq model" value={groqModel} onChange={(event) => setGroqModel(event.target.value)} />
                <Input label="GitHub token" type="password" value={githubToken} onChange={(event) => setGithubToken(event.target.value)} placeholder={integration?.github_token_configured ? 'Leave blank to keep existing token' : 'GitHub personal access token'} />
                <Input label="Webhook secret" type="password" value={webhookSecret} onChange={(event) => setWebhookSecret(event.target.value)} placeholder={integration?.webhook_secret_configured ? 'Leave blank to keep existing secret' : 'Set a unique webhook secret'} />
                <Input label="Groq API key" type="password" value={groqApiKey} onChange={(event) => setGroqApiKey(event.target.value)} placeholder={integration?.groq_api_key_configured ? 'Leave blank to keep existing key' : 'Groq API key'} />
                {integrationError && <p className="create-task-error" role="alert">{integrationError}</p>}
              </form>
            </Modal>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="page-content">
      <div className="page-intro">
        <div>
          <span className="eyebrow">WORKSPACE</span>
          <h1>Projects</h1>
          <p>Organize engineering work, ownership and repository context.</p>
        </div>
        <Button size="sm" onClick={openCreate}>
          <Plus size={15} /> New project
        </Button>
      </div>

      {loading && <section className="project-state">Loading projects...</section>}
      {error && (
        <section className="project-state project-state-error" role="alert">
          <span>{error}</span>
          <Button variant="secondary" size="sm" onClick={() => void loadData()}>Try again</Button>
        </section>
      )}
      {!loading && !error && projects.length === 0 && (
        <section className="project-state project-empty-state">
          <div className="project-empty-icon"><FolderKanban size={22} /></div>
          <strong>No projects yet</strong>
          <p>Create your first project to give tasks a home.</p>
          <Button size="sm" onClick={openCreate}><Plus size={15} /> Create project</Button>
        </section>
      )}
      {!loading && !error && projects.length > 0 && (
        <div className="project-grid">
          {projects.map((item) => (
            <Link className="project-card" to={`/projects/${item.id}`} key={item.id}>
              <div className="project-card-top">
                <span className="project-card-mark"><FolderKanban size={18} /></span>
                <span className={`project-status project-status-${item.status.toLowerCase()}`}>
                  {item.status === 'ACTIVE' ? 'Active' : 'Archived'}
                </span>
              </div>
              <span className="project-card-key">{item.key}</span>
              <h2>{item.name}</h2>
              <p>{item.description || 'No description provided.'}</p>
              <div className="project-card-footer">
                <span>{item.task_count} {item.task_count === 1 ? 'task' : 'tasks'}</span>
                <span className="project-card-open">Open project <span>→</span></span>
              </div>
            </Link>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        title="Create a project"
        description="Set up a home for your team's work."
        onClose={() => { if (!creating) setCreateOpen(false) }}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</Button>
            <Button size="sm" type="submit" form="create-project-form" disabled={creating || !name.trim() || !key.trim()}>
              {creating ? 'Creating...' : 'Create project'}
            </Button>
          </>
        }
      >
        <form id="create-project-form" className="create-task-form" onSubmit={(event) => void handleCreateProject(event)}>
          <Input
            label="Project name"
            placeholder="e.g. Developer platform"
            value={name}
            onChange={(event) => {
              const nextName = event.target.value
              setName(nextName)
              if (!keyEdited) setKey(suggestedKey(nextName))
            }}
            required
            maxLength={150}
            autoFocus
          />
          <Input
            label="Project key"
            placeholder="e.g. DEVP"
            hint="2-10 letters or digits; must start with a letter."
            value={key}
            onChange={(event) => {
              setKey(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))
              setKeyEdited(true)
            }}
            required
            maxLength={10}
          />
          <Textarea
            label="Description"
            placeholder="What is this project for?"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={3}
          />
          <Input
            label="GitHub repository"
            placeholder="https://github.com/org/repository"
            type="url"
            value={githubRepo}
            onChange={(event) => setGithubRepo(event.target.value)}
          />
          {createError && <p className="create-task-error" role="alert">{createError}</p>}
        </form>
      </Modal>

      <Modal
        open={integrationOpen}
        title="Integration settings"
        description="Configure how this project integrates with GitHub and AI services."
        onClose={() => { if (!integrationSaving) setIntegrationOpen(false) }}
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setIntegrationOpen(false)} disabled={integrationSaving}>Cancel</Button>
            <Button size="sm" type="submit" form="integration-settings-form" disabled={integrationSaving}>
              {integrationSaving ? 'Saving...' : 'Save integration'}
            </Button>
          </>
        }
      >
        <form id="integration-settings-form" className="create-task-form" onSubmit={(event) => void saveIntegration(event)}>
          <div className="project-integration-card">
            <div className="project-integration-header">
              <h3>GitHub Integration</h3>
            </div>
            <div className="project-integration-content">
              <p>Connect this project to a GitHub repository to enable automation and AI features.</p>
              <Input
                label="GitHub repository"
                placeholder="https://github.com/org/repository"
                type="url"
                value={githubRepo}
                onChange={(event) => setGithubRepo(event.target.value)}
              />
            </div>
          </div>

          <div className="project-integration-card">
            <div className="project-integration-header">
              <h3>AI Integration</h3>
            </div>
            <div className="project-integration-content">
              <p>Enable AI features for this project, including automated task generation and GitHub comment analysis.</p>
              <div className="project-integration-ai-settings">
                <label>
                  <input
                    type="checkbox"
                    checked={integrationAiEnabled}
                    onChange={(e) => setIntegrationAiEnabled(e.target.checked)}
                  />
                  Enable AI integration
                </label>
                <Input
                  label="OpenAI model"
                  placeholder="e.g. openai/gpt-oss-20b"
                  value={groqModel}
                  onChange={(event) => setGroqModel(event.target.value)}
                />
              </div>
            </div>
          </div>

          {integrationError && <p className="create-task-error" role="alert">{integrationError}</p>}
        </form>
      </Modal>
    </div>
  )
}

export default ProjectsPage
