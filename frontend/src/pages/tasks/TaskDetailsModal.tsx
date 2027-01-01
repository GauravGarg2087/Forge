
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Clock3, MessageSquare, Send } from 'lucide-react'
import Button from '../../components/ui/Button'
import Modal from '../../components/ui/Modal'
import Textarea from '../../components/ui/Textarea'
import Input from '../../components/ui/Input'
import { apiFetch } from '../../services/api/client'
import type { Task } from './types'
import './TaskDetailsModal.css'

type Comment = {
  id: string
  member_id: string
  content: string
  visibility: string
  created_at: string
}

type Activity = {
  id: string
  member_id: string
  action: string
  details: Record<string, unknown>
  created_at: string
}

type PullRequestReview = {
  id: string
  repository: string
  pull_request_number: number
  head_sha: string
  status: string
  summary: string
  comment_url: string
  error_message: string
  created_at: string
  updated_at: string
}

type TaskDetailsModalProps = {
  task: Task | null
  accountId: string
  workspaceRole: 'ADMIN' | 'MEMBER'
  onClose: () => void
  onUpdated?: (task: Task) => void
  onDeleted?: (taskId: string) => void
}

function formatLabel(value: string) {
  return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function describeActivity(activity: Activity) {
  if (activity.action === 'created') return 'created this task'
  if (activity.action === 'commented') return 'added a comment'
  const changes = Object.entries(activity.details).map(([field, value]) => {
    if (value && typeof value === 'object' && 'from' in value && 'to' in value) {
      const change = value as { from: unknown; to: unknown }
      return `${formatLabel(field)}: ${String(change.from || '—')} → ${String(change.to || '—')}`
    }
    return formatLabel(field)
  })
  return changes.length ? `updated ${changes.join(' · ')}` : 'updated this task'
}

function TaskDetailsModal({ task, accountId, workspaceRole, onClose, onUpdated, onDeleted }: TaskDetailsModalProps) {
  const [comments, setComments] = useState<Comment[]>([])
  const [activities, setActivities] = useState<Activity[]>([])
  const [reviews, setReviews] = useState<PullRequestReview[]>([])
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [content, setContent] = useState('')
  const [error, setError] = useState('')
  const [prRepository, setPrRepository] = useState('')
  const [prNumber, setPrNumber] = useState('')
  const [prSha, setPrSha] = useState('')
  const [projectAdmin, setProjectAdmin] = useState<{ projectId: string; isAdmin: boolean } | null>(null)
  const [workspaceMembers, setWorkspaceMembers] = useState<{ id: string; name: string }[]>([])
  const [reassignMemberId, setReassignMemberId] = useState('')

  useEffect(() => {
    if (!task) return
    const selectedTask = task
    let active = true
    async function loadDetails() {
      try {
        const [commentsResponse, activityResponse, reviewsResponse] = await Promise.all([
          apiFetch(`/tasks/${selectedTask.id}/comments`),
          apiFetch(`/tasks/${selectedTask.id}/activity`),
          apiFetch(`/tasks/${selectedTask.id}/pull-requests`),
        ])
        if (!commentsResponse.ok) throw new Error((await commentsResponse.text()) || 'Unable to load comments.')
        if (!activityResponse.ok) throw new Error((await activityResponse.text()) || 'Unable to load activity.')
        if (!reviewsResponse.ok) throw new Error((await reviewsResponse.text()) || 'Unable to load pull request reviews.')
        const [commentData, activityData, reviewData] = await Promise.all([
          commentsResponse.json() as Promise<{ comments: Comment[] }>,
          activityResponse.json() as Promise<{ activities: Activity[] }>,
          reviewsResponse.json() as Promise<{ reviews: PullRequestReview[] }>,
        ])
        if (active) {
          setComments(commentData.comments)
          setActivities(activityData.activities)
          setReviews(reviewData.reviews)
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load task history.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadDetails()
    return () => { active = false }
  }, [task])

  async function handleComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!task || !content.trim() || sending) return
    setSending(true)
    setError('')
    try {
      const response = await apiFetch(`/tasks/${task.id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: content.trim(), visibility: 'PUBLIC' }),
      })
      if (!response.ok) throw new Error((await response.text()) || 'Unable to add comment.')
      const created = (await response.json()) as Comment
      setComments((current) => [...current, created])
      setContent('')
      const activityResponse = await apiFetch(`/tasks/${task.id}/activity`)
      if (activityResponse.ok) {
        const data = (await activityResponse.json()) as { activities: Activity[] }
        setActivities(data.activities)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add comment.')
    } finally {
      setSending(false)
    }
  }

  async function handleLinkPullRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!task || !prRepository.trim() || !prNumber.trim() || !/^([A-Fa-f0-9]{40}|[A-Fa-f0-9]{64})$/.test(prSha.trim())) return
    setSending(true)
    setError('')
    try {
      const response = await apiFetch(`/tasks/${task.id}/pull-requests`, {
        method: 'POST',
        body: JSON.stringify({ repository: prRepository.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, ''), pull_request_number: Number(prNumber), head_sha: prSha.trim().toLowerCase() }),
      })
      if (!response.ok) throw new Error((await response.text()) || 'Could not link pull request')
      setPrRepository(''); setPrNumber(''); setPrSha('')
      const reviewsResponse = await apiFetch(`/tasks/${task.id}/pull-requests`)
      if (reviewsResponse.ok) {
        const data = await reviewsResponse.json() as { reviews: PullRequestReview[] }
        setReviews(data.reviews)
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not link pull request') }
    finally { setSending(false) }
  }

  async function setTaskStatus(status: string) {
    if (!task) return
    setSending(true)
    setError('')
    try {
      const response = await apiFetch(`/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify({ status }) })
      if (!response.ok) throw new Error((await response.text()) || 'Could not update task status')
      const updated = await response.json() as Task
      onUpdated?.(updated)
      const activityResponse = await apiFetch(`/tasks/${task.id}/activity`)
      if (activityResponse.ok) {
        const data = await activityResponse.json() as { activities: Activity[] }
        setActivities(data.activities)
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update task status') }
    finally { setSending(false) }
  }

  async function reassignTask() {
    if (!task || !reassignMemberId) return
    setSending(true); setError('')
    try {
      const response = await apiFetch(`/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify({ assignee_id: reassignMemberId }) })
      if (!response.ok) throw new Error((await response.text()) || 'Could not reassign task')
      const updated = await response.json() as Task
      onUpdated?.(updated); setReassignMemberId('')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not reassign task') }
    finally { setSending(false) }
  }

  async function deleteTask() {
    if (!task || !window.confirm(`Delete ${task.task_key}? This cannot be undone.`)) return
    setSending(true); setError('')
    try {
      const response = await apiFetch(`/tasks/${task.id}`, { method: 'DELETE' })
      if (!response.ok) throw new Error((await response.text()) || 'Could not delete task')
      onDeleted?.(task.id); onClose()
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not delete task') }
    finally { setSending(false) }
  }

  useEffect(() => {
    if (!task) return
    const selectedTask = task
    let active = true
    async function loadMembers() {
      try {
        const response = await apiFetch(`/workspaces/${selectedTask.workspace_id}/members`)
        if (!response.ok) throw new Error((await response.text()) || 'Unable to load workspace members.')
        const data = await response.json() as { id: string; name: string }[]
        if (active) setWorkspaceMembers(data)
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load workspace members.')
      }
    }
    void loadMembers()
    return () => { active = false }
  }, [task])

  useEffect(() => {
    if (!task) return
    const selectedTask = task
    let active = true
    async function loadProjectMembership() {
      try {
        const workspaceId = localStorage.getItem('forge.workspaceId')
        if (workspaceId) {
          const [membershipResponse, memberResponse] = await Promise.all([
            apiFetch(`/projects/${encodeURIComponent(selectedTask.project_id)}/memberships`),
            apiFetch(`/workspaces/${encodeURIComponent(workspaceId)}/members`),
          ])
          if (membershipResponse.ok) {
            const data = await membershipResponse.json() as { memberships: { member_id: string; role: string }[] }
            if (active) {
              setProjectAdmin({
                projectId: selectedTask.project_id,
                isAdmin: data.memberships.some(
                  (membership) => membership.member_id === accountId && membership.role === 'PROJECT_ADMIN'
                ),
              })
            }
          }
          if (memberResponse.ok) {
            const data = await memberResponse.json() as { members: { id: string; name: string }[] }
            if (active) setWorkspaceMembers(Array.from(data.members || []))
          }
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load project membership.')
      }
    }
    void loadProjectMembership()
    return () => { active = false }
  }, [task, accountId])

  if (!task) return null

  const canAdminister =
    workspaceRole === 'ADMIN' ||
    (projectAdmin?.projectId === task.project_id && projectAdmin.isAdmin)
  const isAssignedDeveloper = task.assignee_id === accountId

  return (
    <Modal
      open={task !== null}
      title={task ? `${task.task_key} · ${task.title}` : 'Task details'}
      description="Comments and a timeline of task changes."
      onClose={onClose}
      footer={<Button variant="secondary" size="sm" onClick={onClose}>Close</Button>}
    >
      <div className="task-details-content">
        {error && <p className="create-task-error" role="alert">{error}</p>}
        <section className="task-detail-section">
          <h3><MessageSquare size={15} /> Comments <span>{comments.length}</span></h3>
          {loading && <p className="task-details-empty">Loading task history...</p>}
          {!loading && comments.length === 0 && <p className="task-details-empty">No comments yet.</p>}
          {comments.map((comment) => (
            <article className="task-comment" key={comment.id}>
              <div><strong>{comment.member_id}</strong><time>{new Date(comment.created_at).toLocaleString()}</time></div>
              <p>{comment.content}</p>
            </article>
          ))}
          <form className="task-comment-form" onSubmit={(event) => void handleComment(event)}>
            <Textarea
              label="Add a comment"
              placeholder="Share an update or ask a question..."
              value={content}
              onChange={(event) => setContent(event.target.value)}
              rows={3}
              maxLength={5000}
            />
            <Button size="sm" type="submit" disabled={!content.trim() || sending}>
              <Send size={14} /> {sending ? 'Posting...' : 'Post comment'}
            </Button>
          </form>
        </section>

        <section className="task-detail-section task-activity-section">
          <h3><Clock3 size={15} /> Activity <span>{activities.length}</span></h3>
          {!loading && activities.length === 0 && <p className="task-details-empty">No activity recorded yet.</p>}
          <div className="task-activity-list">
            {activities.map((activity) => (
              <article className="task-activity-item" key={activity.id}>
                <span className="task-activity-dot" />
                <div><p><strong>{activity.member_id || 'System'}</strong> {describeActivity(activity)}</p><time>{new Date(activity.created_at).toLocaleString()}</time></div>
              </article>
            ))}
          </div>
        </section>

        <section className="task-detail-section">
          <h3>Linked pull requests <span>{reviews.length}</span></h3>
          {reviews.length === 0 && <p className="task-details-empty">No pull requests linked yet.</p>}
          {reviews.map((review) => (
            <article className="task-pr-review" key={review.id}>
              <div><strong>#{review.pull_request_number}</strong><span>{review.repository}</span><time>{new Date(review.updated_at).toLocaleString()}</time></div>
              <span className={`task-review-status task-review-${review.status.toLowerCase()}`}>{review.status}</span>
              {review.summary && <p>{review.summary}</p>}
              {review.error_message && <p className="create-task-error">{review.error_message}</p>}
              {review.comment_url && <a href={review.comment_url} target="_blank" rel="noreferrer">View GitHub review</a>}
            </article>
          ))}
          <form className="task-comment-form" onSubmit={(event) => void handleLinkPullRequest(event)}>
            <Input label="GitHub repository" placeholder="owner/repository" value={prRepository} onChange={(event) => setPrRepository(event.target.value)} />
            <Input label="Pull request number" type="number" min="1" value={prNumber} onChange={(event) => setPrNumber(event.target.value)} />
            <Input label="Head commit SHA" placeholder="40 or 64 hexadecimal characters" value={prSha} onChange={(event) => setPrSha(event.target.value)} />
            <Button size="sm" type="submit" disabled={sending || !prRepository.trim() || !prNumber.trim() || !prSha.trim()}>Link pull request</Button>
          </form>
        </section>

        <section className="task-detail-section task-workflow-section">
          <h3>Task workflow</h3>
          <div className="task-workflow-actions">
            {canAdminister && task.status === 'IN_REVIEW' && <>
              <Button size="sm" onClick={() => void setTaskStatus('DONE')} disabled={sending}>Approve &amp; Done</Button>
              <Button variant="secondary" size="sm" onClick={() => void setTaskStatus('IN_PROGRESS')} disabled={sending}>Reject / Return</Button>
            </>}
            {canAdminister && (task.status === 'DONE' || task.status === 'CANCELLED') && <Button variant="secondary" size="sm" onClick={() => void setTaskStatus('TODO')} disabled={sending}>Reopen</Button>}
            {canAdminister && task.status !== 'CANCELLED' && task.status !== 'DONE' && <Button variant="ghost" size="sm" onClick={() => void setTaskStatus('CANCELLED')} disabled={sending}>Close / Cancel</Button>}
            {isAssignedDeveloper && (task.status === 'BACKLOG' || task.status === 'TODO') && <Button size="sm" onClick={() => void setTaskStatus('IN_PROGRESS')} disabled={sending}>Start task</Button>}
            {isAssignedDeveloper && task.status === 'IN_PROGRESS' && <>
              <Button size="sm" onClick={() => void setTaskStatus('IN_REVIEW')} disabled={sending}>Submit for review</Button>
              <Button variant="secondary" size="sm" onClick={() => void setTaskStatus('BLOCKED')} disabled={sending}>Mark blocked</Button>
            </>}
            {isAssignedDeveloper && task.status === 'BLOCKED' && <Button size="sm" onClick={() => void setTaskStatus('IN_PROGRESS')} disabled={sending}>Resume task</Button>}
            {canAdminister && <>
              <select className="field-input" aria-label="Reassign task" value={reassignMemberId} onChange={(event) => setReassignMemberId(event.target.value)}>
                <option value="">Select a member to reassign</option>
                {workspaceMembers.map((member) => <option key={member.id} value={member.id}>{member.name} · {member.id}</option>)}
              </select>
              <Button variant="secondary" size="sm" onClick={() => void reassignTask()} disabled={sending || !reassignMemberId}>Reassign</Button>
              <Button variant="danger" size="sm" onClick={() => void deleteTask()} disabled={sending}>Delete task</Button>
            </>}
          </div>
          <p className="task-workflow-note">Assigned developers may move work to In Progress, In Review, or Blocked. Workspace administrators and project administrators approve, close, reopen, reassign, and delete tasks.</p>
        </section>
      </div>
    </Modal>
  )
}

export default TaskDetailsModal
