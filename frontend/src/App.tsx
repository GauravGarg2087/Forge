import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  Activity,
  CheckSquare,
  Columns3,
  FolderKanban,
  LayoutDashboard,
  List,
  Menu,
  MessageSquare,
  Users,
  Plus,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react'
import { BrowserRouter, NavLink, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import Select from './components/ui/Select'
import Button from './components/ui/Button'
import Modal from './components/ui/Modal'
import Input from './components/ui/Input'
import Textarea from './components/ui/Textarea'
import ProjectsPage from './pages/projects/ProjectsPage'
import ChatPage from './pages/chat/ChatPage'
import MembersPage from './pages/members/MembersPage'
import TaskDetailsModal from './pages/tasks/TaskDetailsModal'
import AuthPage from './pages/auth/AuthPage'
import HomePage from './pages/home/HomePage'
import ProfilePage from './pages/profile/ProfilePage'
import PublicProfilePage from './pages/profile/PublicProfilePage'
import type { Task } from './pages/tasks/types'
import { apiFetch, apiJson } from './services/api/client'
import './App.css'

type ProjectOption = {
  id: string
  name: string
  key: string
}

type Account = { id: string; email: string; name: string; avatar_url: string; bio: string }
type Workspace = {
  id: string
  name: string
  description: string
  role: 'ADMIN' | 'MEMBER'
  allow_member_project_creation: boolean
  allow_member_task_creation: boolean
}
type Invitation = { id: string; workspace_id: string; workspace_name: string; invited_by_member_id: string; created_at: string }

type TasksResponse = {
  tasks: Task[]
}

const navigation = [
  { label: 'Overview', path: '/workspace', icon: LayoutDashboard },
  { label: 'Projects', path: '/projects', icon: FolderKanban },
  { label: 'Tasks', path: '/tasks', icon: CheckSquare },
  { label: 'Chat', path: '/chat', icon: MessageSquare },
  { label: 'Members', path: '/members', icon: Users },
]

const pageDescriptions: Record<string, string> = {
  '/projects': 'Organize your engineering work into projects.',
  '/tasks': 'Track tasks, ownership and progress.',
  '/chat': 'Communicate with your project team.',
  '/members': 'See who belongs to your workspace.',
  '/settings': 'Manage your workspace preferences.',
}

const taskStatuses = [
  { label: 'Backlog', value: 'BACKLOG' },
  { label: 'To do', value: 'TODO' },
  { label: 'In progress', value: 'IN_PROGRESS' },
  { label: 'In review', value: 'IN_REVIEW' },
  { label: 'Blocked', value: 'BLOCKED' },
  { label: 'Done', value: 'DONE' },
  { label: 'Cancelled', value: 'CANCELLED' },
]

function Sidebar({
  open,
  onClose,
  account,
  workspaces,
  selectedWorkspace,
  onSelectWorkspace,
}: {
  open: boolean
  onClose: () => void
  account: Account
  workspaces: Workspace[]
  selectedWorkspace: Workspace | null
  onSelectWorkspace: (workspaceId: string) => void
}) {
  return (
    <>
      {open && (
        <button
          className="sidebar-overlay"
          onClick={onClose}
          aria-label="Close navigation"
        />
      )}

      <aside className={`sidebar ${open ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">F</div>
          <span>forge</span>
          <button
            className="mobile-close"
            onClick={onClose}
            aria-label="Close navigation"
          >
            <X size={19} />
          </button>
        </div>

        <label className="workspace-switcher">
          <div className="workspace-avatar">{selectedWorkspace?.name.slice(0, 1).toUpperCase() ?? 'F'}</div>
          <div className="workspace-info">
            <span className="workspace-label">Active workspace</span>
            <select aria-label="Switch workspace" value={selectedWorkspace?.id ?? ''} onChange={(event) => onSelectWorkspace(event.target.value)}>
              <option value="">Personal home</option>
              {workspaces.map((workspace) => <option value={workspace.id} key={workspace.id}>{workspace.name}</option>)}
            </select>
          </div>
          {/* Native select arrow is used for the workspace switcher. */}
        </label>

        <div className="nav-section">
          <span className="nav-heading">WORKSPACE</span>
          <nav className="navigation">
            {navigation.map(({ label, path, icon: Icon }) => (
              <NavLink
                key={path}
                to={path}
                end={path === '/'}
                className={({ isActive }) =>
                  `nav-link ${isActive ? 'nav-link-active' : ''}`
                }
                onClick={onClose}
              >
                <Icon size={18} strokeWidth={1.8} />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="sidebar-bottom">
          <div className="sidebar-footer">
            <div className="footer-indicator" />
            <NavLink to="/profile" onClick={onClose}>{account.name} · {account.id}</NavLink>
          </div>
        </div>
      </aside>
    </>
  )
}

function PageHeader({ onMenuClick, workspace }: { onMenuClick: () => void; workspace: Workspace | null }) {
  const location = useLocation()

  const currentPage =
    navigation.find((item) => item.path === location.pathname)?.label ??
    (location.pathname.startsWith('/projects/') ? 'Projects' : undefined) ??
    (location.pathname === '/settings' ? 'Settings' : '')

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className="mobile-menu"
          onClick={onMenuClick}
          aria-label="Open navigation"
        >
          <Menu size={20} />
        </button>
        <NavLink className="breadcrumb" to="/">{workspace?.name ?? 'Personal home'}</NavLink>
        {currentPage && <><span className="breadcrumb-separator">/</span><span className="breadcrumb-current">{currentPage}</span></>}
      </div>
    </header>
  )
}

function Overview({ workspace }: { workspace: Workspace | null }) {
  const [summary, setSummary] = useState({ projects: 0, tasks: 0, review: 0, done: 0 })
  useEffect(() => {
    let active = true
    Promise.all([apiFetch('/projects'), apiFetch('/tasks')]).then(async ([projectResponse, taskResponse]) => {
      if (!projectResponse.ok || !taskResponse.ok) return
      const projectData = await projectResponse.json() as { projects: ProjectOption[] }
      const taskData = await taskResponse.json() as TasksResponse
      const tasks = Array.isArray(taskData.tasks) ? taskData.tasks : []
      if (active) setSummary({ projects: projectData.projects?.length ?? 0, tasks: tasks.length, review: tasks.filter((task) => task.status === 'IN_REVIEW').length, done: tasks.filter((task) => task.status === 'DONE').length })
    }).catch(() => undefined)
    return () => { active = false }
  }, [workspace?.id])
  return (
    <div className="page-content">
      <div className="page-intro">
        <div>
          <span className="eyebrow">WORKSPACE OVERVIEW</span>
          <h1>{workspace?.name ?? 'Your engineering workspace'}</h1>
          <p>
            A shared place to organize projects, tasks and team communication.
          </p>
        </div>
      </div>

      <section className="welcome-panel">
        <div className="welcome-icon">
          <Activity size={22} strokeWidth={1.7} />
        </div>
        <div>
          <h2>Forge is taking shape.</h2>
          <p>
            Your frontend foundation is ready. Connect your workspace services
            to start managing engineering work here.
          </p>
        </div>
      </section>

      <div className="section-heading">
        <h2>Workspace modules</h2>
        <span>APPLICATION NAVIGATION</span>
      </div>

      <div className="module-list">
        {navigation.slice(1).map(({ label, path, icon: Icon }) => (
          <NavLink to={path} className="module-item" key={path}>
            <div className="module-icon">
              <Icon size={19} strokeWidth={1.8} />
            </div>
            <div className="module-info">
              <h3>{label}</h3>
              <p>{pageDescriptions[path]}</p>
            </div>
            <span className="module-arrow">→</span>
          </NavLink>
        ))}
      </div>

      <section className="workspace-summary">
        <div className="summary-card">
          <h3>Projects</h3>
          <p className="summary-number">{summary.projects}</p>
          <p className="summary-description">Total number of projects</p>
        </div>

        <div className="summary-card">
          <h3>Tasks</h3>
          <p className="summary-number">{summary.tasks}</p>
          <p className="summary-description">Total number of tasks</p>
        </div>

        <div className="summary-card">
          <h3>In Review</h3>
          <p className="summary-number">{summary.review}</p>
          <p className="summary-description">Tasks currently under review</p>
        </div>

        <div className="summary-card">
          <h3>Done</h3>
          <p className="summary-number">{summary.done}</p>
          <p className="summary-description">Completed tasks</p>
        </div>
      </section>

      <section className="stats-grid">
        <article className="stat-card"><span>Projects</span><strong>{summary.projects}</strong></article>
        <article className="stat-card"><span>Tasks</span><strong>{summary.tasks}</strong></article>
        <article className="stat-card"><span>In review</span><strong>{summary.review}</strong></article>
        <article className="stat-card"><span>Completed</span><strong>{summary.done}</strong></article>
      </section>
    </div>
  )
}

function formatLabel(value: string) {
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function TasksPage({ accountId, workspaceRole }: { accountId: string; workspaceRole: 'ADMIN' | 'MEMBER' }) {
  const [searchParams] = useSearchParams()
  const projectFromUrl = searchParams.get('project_id') ?? ''
  const [projects, setProjects] = useState<ProjectOption[]>([])
  const [selectedProjectId, setSelectedProjectId] = useState(projectFromUrl || 'ALL')
  const [tasks, setTasks] = useState<Task[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [priorityFilter, setPriorityFilter] = useState('ALL')
  const [updatingTaskId, setUpdatingTaskId] = useState('')
  const [updateError, setUpdateError] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')
  const [newTitle, setNewTitle] = useState('')
  const [newDescription, setNewDescription] = useState('')
  const [newPriority, setNewPriority] = useState('MEDIUM')
  const [newAssigneeId, setNewAssigneeId] = useState('')
  const [newDueDate, setNewDueDate] = useState('')
  const [newProjectId, setNewProjectId] = useState('')
  const [editingTask, setEditingTask] = useState<Task | null>(null)
  const [editing, setEditing] = useState(false)
  const [editError, setEditError] = useState('')
  const [editTitle, setEditTitle] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editPriority, setEditPriority] = useState('MEDIUM')
  const [editAssigneeId, setEditAssigneeId] = useState('')
  const [editDueDate, setEditDueDate] = useState('')
  const [deletingTask, setDeletingTask] = useState<Task | null>(null)
  const [detailsTask, setDetailsTask] = useState<Task | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board')
  const [draggingTaskId, setDraggingTaskId] = useState('')
  const [workspaceMembers, setWorkspaceMembers] = useState<WorkspaceMemberOption[]>([])
  const [assigneeSearch, setAssigneeSearch] = useState('')

  async function loadTasks(projectId = selectedProjectId) {
    setLoading(true)
    setError('')

    try {
      const query = projectId && projectId !== 'ALL'
        ? `?project_id=${encodeURIComponent(projectId)}`
        : ''
      const response = await apiFetch(`/tasks${query}`)

      if (!response.ok) {
        const message = await response.text()
        throw new Error(message || `Request failed (${response.status})`)
      }

      const data = (await response.json()) as TasksResponse
      setTasks(Array.isArray(data.tasks) ? data.tasks : [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load tasks.')
    } finally {
      setLoading(false)
    }
  }

  async function handleStatusChange(taskId: string, status: string) {
    setUpdatingTaskId(taskId)
    setUpdateError('')

    try {
      const response = await apiFetch(`/tasks/${taskId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status }),
      })

      if (!response.ok) {
        const message = await response.text()
        throw new Error(message || `Request failed (${response.status})`)
      }

      const updatedTask = (await response.json()) as Task

      setTasks((currentTasks) =>
        currentTasks.map((task) =>
          task.id === taskId ? updatedTask : task,
        ),
      )
    } catch (err) {
      setUpdateError(
        err instanceof Error ? err.message : 'Unable to update task status.',
      )
    } finally {
      setUpdatingTaskId('')
    }
  }

  function openEditTask(task: Task) {
    setEditingTask(task)
    setEditTitle(task.title)
    setEditDescription(task.description)
    setEditPriority(task.priority)
    setEditAssigneeId(task.assignee_id)
    setEditDueDate(task.due_date)
    setEditError('')

    const currentMember = workspaceMembers.find((member) => member.id === task.assignee_id)
    setAssigneeSearch(currentMember ? `${currentMember.name} · ${currentMember.id}` : task.assignee_id)
  }

  async function handleEditTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!editingTask) return

    if (assigneeSearch.trim() && !workspaceMembers.find((member) => member.id === editAssigneeId && `${member.name} · ${member.id}` === assigneeSearch)) {
      setEditError('Select an existing workspace member as the assignee.')
      return
    }

    setEditing(true)
    setEditError('')

    try {
      const response = await apiFetch(`/tasks/${editingTask.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: editTitle.trim(),
          description: editDescription.trim(),
          priority: editPriority,
          assignee_id: editAssigneeId,
          due_date: editDueDate,
        }),
      })

      if (!response.ok) {
        const message = await response.text()
        throw new Error(message || `Request failed (${response.status})`)
      }

      const updatedTask = (await response.json()) as Task

      setTasks((currentTasks) =>
        currentTasks.map((task) =>
          task.id === editingTask.id ? updatedTask : task,
        ),
      )

      setEditingTask(null)
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : 'Unable to update task.',
      )
    } finally {
      setEditing(false)
    }
  }

  function openDeleteTask(task: Task) {
    setDeletingTask(task)
    setDeleteError('')
  }

  async function handleDeleteTask() {
    if (!deletingTask || deleting) return

    setDeleting(true)
    setDeleteError('')

    try {
      const response = await apiFetch(`/tasks/${deletingTask.id}`, {
        method: 'DELETE',
      })

      if (!response.ok) {
        const message = await response.text()
        throw new Error(message || `Request failed (${response.status})`)
      }

      setTasks((currentTasks) =>
        currentTasks.filter((task) => task.id !== deletingTask.id),
      )

      setDeletingTask(null)
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Unable to delete task.',
      )
    } finally {
      setDeleting(false)
    }
  }

  async function handleCreateTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const projectId = newProjectId || (selectedProjectId !== 'ALL' ? selectedProjectId : projects[0]?.id)

    if (!projectId) {
      setCreateError('No project is available for creating tasks.')
      return
    }

    if (assigneeSearch.trim()) {
      const matchedMember = workspaceMembers.find((member) => member.id === newAssigneeId || `${member.name} · ${member.id}` === assigneeSearch)
      if (!matchedMember) {
        setCreateError('Select an existing workspace member as the assignee.')
        return
      }
    }

    setCreating(true)
    setCreateError('')

    try {
      const response = await apiFetch('/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          project_id: projectId,
          title: newTitle.trim(),
          description: newDescription.trim(),
          priority: newPriority,
          assignee_id: newAssigneeId.trim(),
          due_date: newDueDate,
        }),
      })

      if (!response.ok) {
        const message = await response.text()
        throw new Error(message || `Request failed (${response.status})`)
      }

      setCreateOpen(false)
      setNewTitle('')
      setNewDescription('')
      setNewPriority('MEDIUM')
      setNewAssigneeId('')
      setNewDueDate('')

      await loadTasks(projectId)
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : 'Unable to create task.',
      )
    } finally {
      setCreating(false)
    }
  }

  useEffect(() => {
    let active = true

    async function fetchInitialTasks() {
      try {
        const [projectsResponse, response] = await Promise.all([
          apiFetch('/projects'),
          apiFetch(projectFromUrl ? `/tasks?project_id=${encodeURIComponent(projectFromUrl)}` : '/tasks'),
        ])

        if (!projectsResponse.ok) {
          const message = await projectsResponse.text()
          throw new Error(message || `Request failed (${projectsResponse.status})`)
        }

        if (!response.ok) {
          const message = await response.text()
          throw new Error(message || `Request failed (${response.status})`)
        }

        const data = (await response.json()) as TasksResponse
        const projectData = (await projectsResponse.json()) as { projects: ProjectOption[] }

        if (active) {
          const availableProjects = Array.isArray(projectData.projects) ? projectData.projects : []
          setProjects(availableProjects)
          setSelectedProjectId(projectFromUrl || 'ALL')
          setNewProjectId(projectFromUrl || availableProjects[0]?.id || '')
          setTasks(Array.isArray(data.tasks) ? data.tasks : [])
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Unable to load tasks.',
          )
        }
      } finally {
        if (active) {
          setLoading(false)
        }
      }
    }

    async function fetchWorkspaceMembers() {
      const workspaceId = localStorage.getItem('forge.workspaceId')
      if (workspaceId) {
        const memberResponse = await apiFetch('/workspaces/' + encodeURIComponent(workspaceId) + '/members')
        if (memberResponse.ok) {
          const memberData = await memberResponse.json() as { members: WorkspaceMemberOption[] }
          if (active) setWorkspaceMembers(Array.isArray(memberData.members) ? memberData.members : [])
        }
      }
    }

    void fetchInitialTasks()
    void fetchWorkspaceMembers()

    return () => {
      active = false
    }
  }, [projectFromUrl])

  const filteredTasks = tasks.filter((task) => {
    const query = search.trim().toLowerCase()

    const matchesSearch =
      !query ||
      task.task_key.toLowerCase().includes(query) ||
      task.title.toLowerCase().includes(query)

    const matchesStatus =
      statusFilter === 'ALL' || task.status === statusFilter

    const matchesPriority =
      priorityFilter === 'ALL' || task.priority === priorityFilter

    return matchesSearch && matchesStatus && matchesPriority
  })

  return (
    <div className="page-content">
      <div className="page-intro">
        <div>
          <span className="eyebrow">WORKSPACE</span>
          <h1>Tasks</h1>
          <p>Track tasks, ownership and progress across your workspace.</p>
        </div>

        <div className="task-page-actions">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadTasks()}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? 'spin' : ''} />
            Refresh
          </Button>

          <Button
            size="sm"
            onClick={() => {
              setCreateError('')
              setNewProjectId(selectedProjectId !== 'ALL' ? selectedProjectId : projects[0]?.id || '')
              setCreateOpen(true)
            }}
            disabled={projects.length === 0}
          >
            <Plus size={15} />
            New task
          </Button>
        </div>
      </div>

      <section className="task-toolbar">
        <div className="task-search">
          <Search size={16} />
          <input
            type="search"
            aria-label="Search tasks"
            placeholder="Search tasks..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        <div className="task-filters">
          <Select
            aria-label="Filter by project"
            value={selectedProjectId}
            onChange={(event) => {
              const projectId = event.target.value
              setSelectedProjectId(projectId)
              void loadTasks(projectId)
            }}
            options={[
              { label: 'All projects', value: 'ALL' },
              ...projects.map((project) => ({
                label: `${project.key} · ${project.name}`,
                value: project.id,
              })),
            ]}
          />
          <Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            options={[
              { label: 'All statuses', value: 'ALL' },
              ...taskStatuses.map((status) => ({ label: status.label, value: status.value })),
            ]}
          />

          <Select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(event) => setPriorityFilter(event.target.value)}
            options={[
              { label: 'All priorities', value: 'ALL' },
              { label: 'Urgent', value: 'URGENT' },
              { label: 'High', value: 'HIGH' },
              { label: 'Medium', value: 'MEDIUM' },
              { label: 'Low', value: 'LOW' },
            ]}
          />
        </div>
      </section>

      <div className="task-list-heading">
        <div>
          <h2>All tasks</h2>
          <span>
            {loading
              ? 'Loading tasks...'
              : `${filteredTasks.length} of ${tasks.length} tasks`}
          </span>
        </div>

        <span className="project-label">
          {selectedProjectId === 'ALL'
            ? `${projects.length} projects`
            : projects.find((project) => project.id === selectedProjectId)?.key ?? 'Project'}
        </span>
      </div>

      <div className="task-view-switch" role="group" aria-label="Task view">
        <Button
          variant={viewMode === 'board' ? 'secondary' : 'ghost'}
          size="sm"
          aria-pressed={viewMode === 'board'}
          onClick={() => setViewMode('board')}
        >
          <Columns3 size={15} /> Board
        </Button>
        <Button
          variant={viewMode === 'list' ? 'secondary' : 'ghost'}
          size="sm"
          aria-pressed={viewMode === 'list'}
          onClick={() => setViewMode('list')}
        >
          <List size={15} /> List
        </Button>
      </div>

      {error && (
        <section className="task-message task-error" role="alert">
          <div>
            <strong>Couldn't load tasks</strong>
            <p>{error}</p>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadTasks()}
          >
            Try again
          </Button>
        </section>
      )}

      {!error && loading && (
        <section className="task-message" aria-live="polite">
          <span className="loading-indicator" />
          <span>Loading your tasks...</span>
        </section>
      )}

      {updateError && (
        <p className="create-task-error" role="alert">
          Status update failed: {updateError}
        </p>
      )}

      {!loading && !error && filteredTasks.length === 0 && (
        <section className="task-message task-empty">
          <CheckSquare size={22} />
          <strong>
            {tasks.length === 0 ? 'No tasks yet' : 'No matching tasks'}
          </strong>
          <p>
            {tasks.length === 0
              ? projects.length === 0
                ? 'Create a project before adding tasks.'
                : 'Create a task to start tracking work in your project.'
              : 'Try changing your search or filters.'}
          </p>
          {projects.length === 0 && <NavLink className="project-inline-link" to="/projects">Go to projects →</NavLink>}
        </section>
      )}

      {!loading && !error && filteredTasks.length > 0 && viewMode === 'board' && (
        <div className="kanban-board">
          {taskStatuses.map((status) => {
            const columnTasks = filteredTasks.filter((task) => task.status === status.value)
            return (
              <section
                className="kanban-column"
                key={status.value}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault()
                  const taskId = event.dataTransfer.getData('text/plain') || draggingTaskId
                  if (taskId) void handleStatusChange(taskId, status.value)
                  setDraggingTaskId('')
                }}
                aria-label={`${status.label} tasks`}
              >
                <header className="kanban-column-header">
                  <span className={`kanban-status-dot status-${status.value.toLowerCase()}`} />
                  <strong>{status.label}</strong>
                  <span>{columnTasks.length}</span>
                </header>
                <div className="kanban-column-body">
                  {columnTasks.map((task) => (
                    <article
                      className={`kanban-task-card ${draggingTaskId === task.id ? 'kanban-task-dragging' : ''}`}
                      key={task.id}
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData('text/plain', task.id)
                        event.dataTransfer.effectAllowed = 'move'
                        setDraggingTaskId(task.id)
                      }}
                      onDragEnd={() => setDraggingTaskId('')}
                    >
                      <span className="kanban-task-key">{task.task_key}</span>
                      <strong>{task.title}</strong>
                      <span className={`task-priority priority-${task.priority.toLowerCase()}`}>
                        <span />{formatLabel(task.priority)}
                      </span>
                      <div className="kanban-task-meta">
                        <span>{task.assignee_id || 'Unassigned'}</span>
                        <span>{task.due_date || 'No due date'}</span>
                      </div>
                      <button
                        className="kanban-task-details"
                        type="button"
                        onClick={() => setDetailsTask(task)}
                      >
                        Comments & activity
                      </button>
                    </article>
                  ))}
                  {columnTasks.length === 0 && <span className="kanban-drop-hint">Drop task here</span>}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {!loading && !error && filteredTasks.length > 0 && viewMode === 'list' && (
        <div className="task-table-wrap">
          <table className="task-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Status</th>
                <th>Priority</th>
                <th>Assignee</th>
                <th>Due date</th>
                <th></th>
              </tr>
            </thead>

            <tbody>
              {filteredTasks.map((task) => (
                <tr key={task.id}>
                  <td>
                    <div className="task-title-cell">
                      <span className="task-key">{task.task_key}</span>
                      <span className="task-title">{task.title}</span>

                      {task.description && (
                        <span className="task-description">
                          {task.description}
                        </span>
                      )}
                    </div>
                  </td>

                  <td>
                    <select
                      className={`task-status-control status-${task.status.toLowerCase()}`}
                      aria-label={`Change status for ${task.task_key}`}
                      value={task.status}
                      disabled={updatingTaskId === task.id}
                      onChange={(event) =>
                        void handleStatusChange(task.id, event.target.value)
                      }
                    >
                      <option value="BACKLOG">Backlog</option>
                      <option value="TODO">To do</option>
                      <option value="IN_PROGRESS">In progress</option>
                      <option value="IN_REVIEW">In review</option>
                      <option value="BLOCKED">Blocked</option>
                      <option value="DONE">Done</option>
                      <option value="CANCELLED">Cancelled</option>
                    </select>
                  </td>

                  <td>
                    <span
                      className={`task-priority priority-${task.priority.toLowerCase()}`}
                    >
                      <span />
                      {formatLabel(task.priority)}
                    </span>
                  </td>

                  <td>{task.assignee_id || 'Unassigned'}</td>
                  <td>{task.due_date || '—'}</td>

                  <td className="task-actions-cell">
                    <div className="task-actions">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setDetailsTask(task)}
                      >
                        History
                      </Button>

                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openEditTask(task)}
                      >
                        Edit
                      </Button>

                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => openDeleteTask(task)}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={createOpen}
        title="Create a task"
        description="Add a task to a project and set its initial ownership and due date."
        onClose={() => {
          if (!creating) setCreateOpen(false)
        }}
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setCreateOpen(false)}
              disabled={creating}
            >
              Cancel
            </Button>

            <Button
              size="sm"
              type="submit"
              form="create-task-form"
              disabled={creating || !newTitle.trim()}
            >
              {creating ? 'Creating...' : 'Create task'}
            </Button>
          </>
        }
      >
        <form
          id="create-task-form"
          className="create-task-form"
          onSubmit={(event) => void handleCreateTask(event)}
        >
          <Select
            label="Project"
            value={newProjectId}
            onChange={(event) => setNewProjectId(event.target.value)}
            options={projects.map((project) => ({
              label: `${project.key} · ${project.name}`,
              value: project.id,
            }))}
            required
          />
          <Input
            label="Task title"
            placeholder="e.g. Implement user authentication"
            value={newTitle}
            onChange={(event) => setNewTitle(event.target.value)}
            required
            maxLength={255}
            autoFocus
          />

          <Textarea
            label="Description"
            placeholder="Describe what needs to be done..."
            value={newDescription}
            onChange={(event) => setNewDescription(event.target.value)}
            rows={4}
          />

          <Select
            label="Priority"
            value={newPriority}
            onChange={(event) => setNewPriority(event.target.value)}
            options={[
              { label: 'Urgent', value: 'URGENT' },
              { label: 'High', value: 'HIGH' },
              { label: 'Medium', value: 'MEDIUM' },
              { label: 'Low', value: 'LOW' },
            ]}
          />

          <label className="field-label">Assignee</label>
          <input className="field-input" list="new-assignee-options" placeholder="Search name or member ID" value={assigneeSearch} onChange={(event) => { const value=event.target.value; setAssigneeSearch(value); const match=workspaceMembers.find((member)=>`${member.name} · ${member.id}`===value || member.id===value); setNewAssigneeId(match?.id ?? '') }} />
          <datalist id="new-assignee-options">{workspaceMembers.map((member)=><option key={member.id} value={`${member.name} · ${member.id}`} />)}</datalist>

          <Input
            label="Due date"
            type="date"
            value={newDueDate}
            onChange={(event) => setNewDueDate(event.target.value)}
          />

          {createError && (
            <p className="create-task-error" role="alert">
              {createError}
            </p>
          )}
        </form>
      </Modal>

      <Modal
        open={editingTask !== null}
        title="Edit task"
        description={
          editingTask
            ? `Update ${editingTask.task_key}`
            : 'Update task details.'
        }
        onClose={() => {
          if (!editing) setEditingTask(null)
        }}
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setEditingTask(null)}
              disabled={editing}
            >
              Cancel
            </Button>

            <Button
              size="sm"
              type="submit"
              form="edit-task-form"
              disabled={editing || !editTitle.trim()}
            >
              {editing ? 'Saving...' : 'Save changes'}
            </Button>
          </>
        }
      >
        <form
          id="edit-task-form"
          className="create-task-form"
          onSubmit={(event) => void handleEditTask(event)}
        >
          <Input
            label="Task title"
            value={editTitle}
            onChange={(event) => setEditTitle(event.target.value)}
            required
            maxLength={255}
          />

          <Textarea
            label="Description"
            value={editDescription}
            onChange={(event) => setEditDescription(event.target.value)}
            rows={4}
          />

          <Select
            label="Priority"
            value={editPriority}
            onChange={(event) => setEditPriority(event.target.value)}
            options={[
              { label: 'Urgent', value: 'URGENT' },
              { label: 'High', value: 'HIGH' },
              { label: 'Medium', value: 'MEDIUM' },
              { label: 'Low', value: 'LOW' },
            ]}
          />

          <label className="field-label">Assignee</label>
          <input className="field-input" list="edit-assignee-options" placeholder="Search name or member ID" value={assigneeSearch} onChange={(event) => { const value=event.target.value; setAssigneeSearch(value); const match=workspaceMembers.find((member)=>`${member.name} · ${member.id}`===value || member.id===value); setEditAssigneeId(match?.id ?? '') }} />
          <datalist id="edit-assignee-options">{workspaceMembers.map((member)=><option key={member.id} value={`${member.name} · ${member.id}`} />)}</datalist>

          <Input
            label="Due date"
            type="date"
            value={editDueDate}
            onChange={(event) => setEditDueDate(event.target.value)}
          />

          {editError && (
            <p className="create-task-error" role="alert">
              {editError}
            </p>
          )}
        </form>
      </Modal>

      <Modal
        open={deletingTask !== null}
        title="Delete task?"
        description={
          deletingTask
            ? `Permanently delete ${deletingTask.task_key}?`
            : 'Permanently delete this task.'
        }
        onClose={() => {
          if (!deleting) setDeletingTask(null)
        }}
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDeletingTask(null)}
              disabled={deleting}
            >
              Cancel
            </Button>

            <Button
              variant="danger"
              size="sm"
              onClick={() => void handleDeleteTask()}
              disabled={deleting}
            >
              {deleting ? 'Deleting...' : 'Delete task'}
            </Button>
          </>
        }
      >
        {deletingTask && (
          <div>
            <p>You are about to permanently delete:</p>
            <p>
              <strong>
                {deletingTask.task_key} — {deletingTask.title}
              </strong>
            </p>
            <p>This action cannot be undone.</p>
          </div>
        )}

        {deleteError && (
          <p className="create-task-error" role="alert">
            {deleteError}
          </p>
        )}
      </Modal>

      <TaskDetailsModal
        key={detailsTask?.id ?? 'none'}
        task={detailsTask}
        accountId={accountId}
        workspaceRole={workspaceRole}
        onClose={() => setDetailsTask(null)}
        onUpdated={(updated) => {
          setTasks((current) => current.map((item) => item.id === updated.id ? updated : item))
          setDetailsTask(updated)
        }}
        onDeleted={(taskId) => setTasks((current) => current.filter((item) => item.id !== taskId))}
      />
    </div>
  )
}

function PlaceholderPage() {
  const location = useLocation()

  const page =
    navigation.find((item) => item.path === location.pathname)?.label ??
    'Settings'

  return (
    <div className="page-content">
      <div className="page-intro">
        <div>
          <span className="eyebrow">WORKSPACE</span>
          <h1>{page}</h1>
          <p>
            {pageDescriptions[location.pathname] ??
              'Manage your Forge workspace.'}
          </p>
        </div>
      </div>

      <section className="empty-state">
        <div className="empty-state-icon">
          <Settings size={22} strokeWidth={1.7} />
        </div>
        <h2>{page} is not connected yet</h2>
        <p>
          This section will be implemented when its backend functionality is
          ready. No placeholder data or simulated actions.
        </p>
      </section>
    </div>
  )
}

function NotFound() {
  return (
    <div className="page-content">
      <section className="empty-state">
        <div className="empty-state-icon">
          <Activity size={22} strokeWidth={1.7} />
        </div>
        <span className="eyebrow">ERROR 404</span>
        <h2>Page not found</h2>
        <p>
          The page you're looking for doesn't exist or may have been moved.
        </p>
        <NavLink to="/" className="back-home">
          Return to overview
        </NavLink>
      </section>
    </div>
  )
}

function WorkspaceRequired() {
  return <section className="project-state">Choose or create a workspace from your personal home before opening its projects, tasks, or conversations.</section>
}

function AppLayout({ account, onAccountUpdated, onLogout }: {
  account: Account
  onAccountUpdated: (account: Account) => void
  onLogout: () => void
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [workspaceLoading, setWorkspaceLoading] = useState(true)
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(() => localStorage.getItem('forge.workspaceId') || '')
  const navigate = useNavigate()

  async function refreshHome() {
    const [workspaceResult, invitationResult] = await Promise.all([
      apiJson<{ workspaces: Workspace[] }>('/workspaces'),
      apiJson<{ invitations: Invitation[] }>('/invitations'),
    ])
    setWorkspaces(workspaceResult.workspaces)
    setInvitations(invitationResult.invitations)
    const saved = localStorage.getItem('forge.workspaceId') || ''
    const selected = workspaceResult.workspaces.find((workspace) => workspace.id === saved) ?? workspaceResult.workspaces[0]
    if (selected) {
      setSelectedWorkspaceId(selected.id)
      localStorage.setItem('forge.workspaceId', selected.id)
    } else {
      setSelectedWorkspaceId('')
      localStorage.removeItem('forge.workspaceId')
    }
  }

  useEffect(() => {
    let active = true
    Promise.all([
      apiJson<{ workspaces: Workspace[] }>('/workspaces'),
      apiJson<{ invitations: Invitation[] }>('/invitations'),
    ]).then(([workspaceResult, invitationResult]) => {
      if (!active) return
      setWorkspaces(workspaceResult.workspaces)
      setInvitations(invitationResult.invitations)
      const saved = localStorage.getItem('forge.workspaceId') || ''
      const selected = workspaceResult.workspaces.find((workspace) => workspace.id === saved) ?? workspaceResult.workspaces[0]
      if (selected) {
        setSelectedWorkspaceId(selected.id)
        localStorage.setItem('forge.workspaceId', selected.id)
      } else {
        setSelectedWorkspaceId('')
        localStorage.removeItem('forge.workspaceId')
      }
    }).catch(() => {
      if (active) { setWorkspaces([]); setInvitations([]) }
    }).finally(() => { if (active) setWorkspaceLoading(false) })
    return () => { active = false }
  }, [])

  const selectedWorkspace = workspaces.find((workspace) => workspace.id === selectedWorkspaceId) ?? null

  function selectWorkspace(workspaceId: string) {
    setSelectedWorkspaceId(workspaceId)
    if (workspaceId) localStorage.setItem('forge.workspaceId', workspaceId)
    else localStorage.removeItem('forge.workspaceId')
    navigate(workspaceId ? '/workspace' : '/')
  }

  return (
    <div className="app-shell">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        account={account}
        workspaces={workspaces}
        selectedWorkspace={selectedWorkspace}
        onSelectWorkspace={selectWorkspace}
      />

      <div className="main-area">
        <PageHeader onMenuClick={() => setSidebarOpen(true)} workspace={selectedWorkspace} />

        <main>
          <Routes key={selectedWorkspaceId}>
            <Route path="/" element={<HomePage account={account} workspaces={workspaces} invitations={invitations} onRefresh={refreshHome} onSelectWorkspace={(workspace) => selectWorkspace(workspace.id)} />} />
            <Route path="/home" element={<HomePage account={account} workspaces={workspaces} invitations={invitations} onRefresh={refreshHome} onSelectWorkspace={(workspace) => selectWorkspace(workspace.id)} />} />
            <Route path="/profile" element={<ProfilePage account={account} onUpdated={onAccountUpdated} onLogout={onLogout} />} />
            <Route path="/workspace" element={workspaceLoading ? <section className="project-state">Loading workspaces…</section> : selectedWorkspace ? <Overview workspace={selectedWorkspace} /> : <WorkspaceRequired />} />
            <Route path="/projects" element={selectedWorkspace ? <ProjectsPage /> : <WorkspaceRequired />} />
            <Route path="/projects/:projectId" element={selectedWorkspace ? <ProjectsPage /> : <WorkspaceRequired />} />
            <Route path="/tasks" element={selectedWorkspace ? <TasksPage accountId={account.id} workspaceRole={selectedWorkspace.role} /> : <WorkspaceRequired />} />
            <Route path="/chat" element={selectedWorkspace ? <ChatPage memberId={account.id} /> : <WorkspaceRequired />} />
            <Route path="/members" element={selectedWorkspace ? <MembersPage workspaceId={selectedWorkspace.id} workspaceName={selectedWorkspace.name} /> : <WorkspaceRequired />} />
            <Route path="/settings" element={<PlaceholderPage />} />
            <Route path="/profiles/:memberId" element={<PublicProfilePage />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
      </div>
    </div>
  )
}

function App() {
  const [account, setAccount] = useState<Account | null>(null)
  const [loadingSession, setLoadingSession] = useState(true)

  useEffect(() => {
    let active = true
    apiJson<Account>('/auth/me').then((current) => { if (active) setAccount(current) })
      .catch(() => { if (active) setAccount(null) })
      .finally(() => { if (active) setLoadingSession(false) })
    return () => { active = false }
  }, [])

  async function logout() {
    try { await apiJson('/auth/logout', { method: 'POST' }) } finally {
      localStorage.removeItem('forge.workspaceId')
      setAccount(null)
    }
  }

  return (
    <BrowserRouter>
      {loadingSession ? <main className="auth-page"><p>Loading your Forge session…</p></main> : account
        ? <AppLayout account={account} onAccountUpdated={setAccount} onLogout={() => void logout()} />
        : <AuthPage onAuthenticated={setAccount} />}
    </BrowserRouter>
  )
}

export default App

type WorkspaceMemberOption = { id: string; name: string; email: string }
