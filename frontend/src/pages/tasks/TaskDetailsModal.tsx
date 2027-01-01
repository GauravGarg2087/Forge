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
  onClose: () => void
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

function TaskDetailsModal({ task, onClose }: TaskDetailsModalProps) {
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
      const activityResponse = await apiFetch(`/tasks/${task.id}/activity`)
      if (activityResponse.ok) {
        const data = await activityResponse.json() as { activities: Activity[] }
        setActivities(data.activities)
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update task status') }
    finally { setSending(false) }
  }

  if (!task) return null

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
            {task.status === 'IN_REVIEW' && <>
              <Button size="sm" onClick={() => void setTaskStatus('DONE')} disabled={sending}>Approve & Done</Button>
              <Button variant="secondary" size="sm" onClick={() => void setTaskStatus('IN_PROGRESS')} disabled={sending}>Reject / Return</Button>
            </>}
            {(task.status === 'DONE' || task.status === 'CANCELLED') && <Button variant="secondary" size="sm" onClick={() => void setTaskStatus('TODO')} disabled={sending}>Reopen</Button>}
            {task.status !== 'CANCELLED' && task.status !== 'DONE' && <Button variant="ghost" size="sm" onClick={() => void setTaskStatus('CANCELLED')} disabled={sending}>Close / Cancel</Button>}
          </div>
        </section>
      </div>
    </Modal>
  )
}

export default TaskDetailsModal
