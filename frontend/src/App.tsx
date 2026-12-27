
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  Activity,
  CheckSquare,
  ChevronDown,
  FolderKanban,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react'
import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import Select from './components/ui/Select'
import Button from './components/ui/Button'
import Modal from './components/ui/Modal'
import Input from './components/ui/Input'
import Textarea from './components/ui/Textarea'
import './App.css'

type Task = {
  id: string
  project_id: string
  task_key: string
  title: string
  description: string
  status: string
  priority: string
  assignee_id: string
}

type TasksResponse = {
  tasks: Task[]
}

const navigation = [
  { label: 'Overview', path: '/', icon: LayoutDashboard },
  { label: 'Projects', path: '/projects', icon: FolderKanban },
  { label: 'Tasks', path: '/tasks', icon: CheckSquare },
  { label: 'Chat', path: '/chat', icon: MessageSquare },
]

const pageDescriptions: Record<string, string> = {
  '/projects': 'Organize your engineering work into projects.',
  '/tasks': 'Track tasks, ownership and progress.',
  '/chat': 'Communicate with your project team.',
  '/settings': 'Manage your workspace preferences.',
}

function Sidebar({
  open,
  onClose,
}: {
  open: boolean
  onClose: () => void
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

        <button className="workspace-switcher">
          <div className="workspace-avatar">F</div>
          <div className="workspace-info">
            <span className="workspace-label">Workspace</span>
            <span className="workspace-name">Engineering team</span>
          </div>
          <ChevronDown size={16} />
        </button>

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
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              `nav-link ${isActive ? 'nav-link-active' : ''}`
            }
            onClick={onClose}
          >
            <Settings size={18} strokeWidth={1.8} />
            <span>Settings</span>
          </NavLink>

          <div className="sidebar-footer">
            <div className="footer-indicator" />
            <span>Forge workspace</span>
          </div>
        </div>
      </aside>
    </>
  )
}

function PageHeader({ onMenuClick }: { onMenuClick: () => void }) {
  const location = useLocation()

  const currentPage =
    navigation.find((item) => item.path === location.pathname)?.label ??
    (location.pathname === '/settings' ? 'Settings' : 'Not found')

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
        <span className="breadcrumb">Workspace</span>
        <span className="breadcrumb-separator">/</span>
        <span className="breadcrumb-current">{currentPage}</span>
      </div>

      <div className="topbar-right">
        <span className="environment-label">
          <span className="environment-dot" />
          Development
        </span>
      </div>
    </header>
  )
}

function Overview() {
  return (
    <div className="page-content">
      <div className="page-intro">
        <div>
          <span className="eyebrow">WORKSPACE OVERVIEW</span>
          <h1>Your engineering workspace</h1>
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

function TasksPage() {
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
  const [editingTask, setEditingTask] = useState<Task | null>(null)
  const [editing, setEditing] = useState(false)
  const [editError, setEditError] = useState('')
  const [editTitle, setEditTitle] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editPriority, setEditPriority] = useState('MEDIUM')
  const [deletingTask, setDeletingTask] = useState<Task | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  async function loadTasks() {
    setLoading(true)
    setError('')

    try {
      const response = await fetch('/api/tasks')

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
      const response = await fetch(`/api/tasks/${taskId}`, {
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
    setEditError('')
  }

  async function handleEditTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!editingTask) return

    setEditing(true)
    setEditError('')

    try {
      const response = await fetch(`/api/tasks/${editingTask.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: editTitle.trim(),
          description: editDescription.trim(),
          priority: editPriority,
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
      const response = await fetch(`/api/tasks/${deletingTask.id}`, {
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

    const projectId = tasks[0]?.project_id

    if (!projectId) {
      setCreateError('No project is available for creating tasks.')
      return
    }

    setCreating(true)
    setCreateError('')

    try {
      const response = await fetch('/api/tasks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          project_id: projectId,
          title: newTitle.trim(),
          description: newDescription.trim(),
          priority: newPriority,
          assignee_id: '',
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

      await loadTasks()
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
        const response = await fetch('/api/tasks')

        if (!response.ok) {
          const message = await response.text()
          throw new Error(message || `Request failed (${response.status})`)
        }

        const data = (await response.json()) as TasksResponse

        if (active) {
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

    void fetchInitialTasks()

    return () => {
      active = false
    }
  }, [])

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
              setCreateOpen(true)
            }}
            disabled={tasks.length === 0}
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
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            options={[
              { label: 'All statuses', value: 'ALL' },
              { label: 'Backlog', value: 'BACKLOG' },
              { label: 'To do', value: 'TODO' },
              { label: 'In progress', value: 'IN_PROGRESS' },
              { label: 'In review', value: 'IN_REVIEW' },
              { label: 'Blocked', value: 'BLOCKED' },
              { label: 'Done', value: 'DONE' },
              { label: 'Cancelled', value: 'CANCELLED' },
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

        <span className="project-label">FRG · Forge Development</span>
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
              ? 'Tasks created in this workspace will appear here.'
              : 'Try changing your search or filters.'}
          </p>
        </section>
      )}

      {!loading && !error && filteredTasks.length > 0 && (
        <div className="task-table-wrap">
          <table className="task-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Status</th>
                <th>Priority</th>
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

                  <td className="task-actions-cell">
                    <div className="task-actions">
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
        description="Add a task to the Forge Development project."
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

function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)

  return (
    <div className="app-shell">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <div className="main-area">
        <PageHeader onMenuClick={() => setSidebarOpen(true)} />

        <main>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/projects" element={<PlaceholderPage />} />
            <Route path="/tasks" element={<TasksPage />} />
            <Route path="/chat" element={<PlaceholderPage />} />
            <Route path="/settings" element={<PlaceholderPage />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
      </div>
    </div>
  )
}

function App() {
  return (
    <BrowserRouter>
      <AppLayout />
    </BrowserRouter>
  )
}

export default App
