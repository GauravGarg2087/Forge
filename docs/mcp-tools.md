# Forge – MCP Tools

The AI/MCP Service exposes tools that allow AI assistants to interact with Forge.

These tools operate through the APIs of other services rather than accessing their databases directly.

## Implemented MCP tools

The following tools are registered by the service and call the authenticated Forge Gateway:

| Tool | Behavior |
|---|---|
| `list_projects` | Lists projects. |
| `list_tasks` | Lists tasks, optionally filtered by project, status, and assignee. |
| `my_tasks` | Lists tasks for the supplied member ID and optional status. |
| `get_task` | Retrieves one task by ID. |
| `search_tasks` | Searches task key, title, and description, optionally scoped to a project. |
| `create_task` | Creates a task with optional priority, assignee, and due date. |
| `update_task` | Updates provided task fields, including clearing assignee or due date with an empty value. |
| `assign_task` | Assigns or unassigns a task. |
| `add_comment` | Adds a public task comment. |
| `handoff_task` | Transfers task responsibility and records a history event. |
| `review_pull_request` | Reviews a supplied diff using the configured AI provider. |
| `triage_task` | Suggests task category, priority, and assignment status without writing changes. |
| `project_standup` | Summarizes project task counts and overdue work. |
| `nudge_overdue_tasks` | Prepares follow-up suggestions for overdue tasks; it does not send messages. |

`list_projects`, `list_tasks`, `my_tasks`, `get_task`, and `search_tasks` are read-only. Writes use Gateway bearer-token validation; task/comment/handoff activity is recorded by Tracker.

## Identity and authorization limitations

MCP HTTP requests require the configured `FORGE_MCP_ACCESS_TOKEN`. Task operations use the service's configured Gateway bearer token; they do not propagate the calling MCP user's identity. Project-membership permission checks and per-user MCP roles are not implemented, so this remains a trusted internal/development integration rather than a production multi-tenant boundary. `get_task` returns task fields; use the Gateway REST comments/activity routes for discussion and audit history.

## 1. Project Tools

### list_projects

Lists projects accessible to the authenticated member.

**Input:**
- member_id (optional)

**Output:**
- project_id
- name
- description
- project_role

## 2. Task Tools

### list_tasks

Lists tasks in a project.

**Input:**
- project_id
- status (optional)
- assignee_member_id (optional)

**Output:**
- List of matching tasks.

### my_tasks

Lists tasks assigned to the authenticated member.

**Input:**
- status (optional)

**Output:**
- List of assigned tasks.

### get_task

Returns details of a particular task.

**Input:**
- task_id

**Output:**
- Task details.
- Assignee information.
- Status and priority.
- Comments and activity history.

### search_tasks

Searches tasks using a text query and optional filters.

**Input:**
- query
- project_id (optional)

**Output:**
- List of matching tasks.

### create_task

Creates a new task.

**Input:**
- project_id
- title
- description
- priority
- assignee_member_id (optional)
- due_date (optional)

**Output:**
- Created task and its task_id.

### update_task

Updates an existing task.

**Input:**
- task_id
- fields to update

**Output:**
- Updated task details.

### assign_task

Assigns a task to a member.

**Input:**
- task_id
- member_id

**Output:**
- Updated assignment information.

## 3. Collaboration Tools

### add_comment

Adds a comment to a task.

**Input:**
- task_id
- content

**Output:**
- Created comment.

### handoff_task

Transfers task responsibility to another member.

**Input:**
- task_id
- to_member_id
- message (optional)

**Output:**
- Handoff details.

## 4. AI Agents

### Triage Agent

`triage_task` uses task text keywords to suggest a category and priority and reports whether the task needs assignment. It does not update the task or guess a member.

### Review Agent

Reviews code changes against task requirements and produces review feedback.

### Standup Agent

`project_standup` summarizes task status counts and overdue tasks for a project.

### Nudge Agent

`nudge_overdue_tasks` identifies unfinished tasks with past due dates and returns a suggested follow-up. It does not send notifications.

## 5. Security

- MCP HTTP requests must include the configured bearer token.
- Personal access tokens should have limited scopes.
- Tokens should expire and be revocable.
- Writes are forwarded through the authenticated Gateway service token; the current MCP service does not provide per-user/project permission checks.
- Tool calls and agent activities should be recorded.

