export type Task = {
  id: string
  project_id: string
  task_key: string
  title: string
  description: string
  status: string
  priority: string
  assignee_id: string
  due_date: string
  workspace_id?: string
}
