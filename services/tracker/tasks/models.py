import uuid

from django.db import models


class Project(models.Model):
    LEGACY_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001"
    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        ARCHIVED = "ARCHIVED", "Archived"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=150)
    key = models.CharField(max_length=10, unique=True)
    description = models.TextField(blank=True)
    github_repo = models.URLField(blank=True)
    lead_id = models.CharField(max_length=100, blank=True)
    workspace_id = models.CharField(max_length=36, default=LEGACY_WORKSPACE_ID, db_index=True)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.ACTIVE,
    )
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.key} - {self.name}"


class ProjectMembership(models.Model):
    class Role(models.TextChoices):
        MENTOR = "MENTOR", "Mentor"
        DEVELOPER = "DEVELOPER", "Developer"
        PROJECT_ADMIN = "PROJECT_ADMIN", "Project Administrator"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name="memberships",
    )
    member_id = models.CharField(max_length=100)
    role = models.CharField(max_length=20, choices=Role.choices)
    joined_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["project", "member_id", "role"],
                name="unique_project_member_role",
            )
        ]

    def __str__(self):
        return f"{self.member_id} - {self.role}"


class Milestone(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name="milestones",
    )
    name = models.CharField(max_length=150)
    description = models.TextField(blank=True)
    due_date = models.DateField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class Task(models.Model):
    class Status(models.TextChoices):
        BACKLOG = "BACKLOG", "Backlog"
        TODO = "TODO", "Todo"
        IN_PROGRESS = "IN_PROGRESS", "In Progress"
        IN_REVIEW = "IN_REVIEW", "In Review"
        BLOCKED = "BLOCKED", "Blocked"
        DONE = "DONE", "Done"
        CANCELLED = "CANCELLED", "Cancelled"

    class Priority(models.TextChoices):
        URGENT = "URGENT", "Urgent"
        HIGH = "HIGH", "High"
        MEDIUM = "MEDIUM", "Medium"
        LOW = "LOW", "Low"

    class Type(models.TextChoices):
        FEATURE = "FEATURE", "Feature"
        BUG = "BUG", "Bug"
        CHORE = "CHORE", "Chore"
        DOCS = "DOCS", "Docs"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(
        Project,
        on_delete=models.CASCADE,
        related_name="tasks",
    )
    milestone = models.ForeignKey(
        Milestone,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="tasks",
    )
    task_key = models.CharField(max_length=30)
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.BACKLOG,
    )
    priority = models.CharField(
        max_length=20,
        choices=Priority.choices,
        default=Priority.MEDIUM,
    )
    task_type = models.CharField(
        max_length=20,
        choices=Type.choices,
        default=Type.FEATURE,
    )
    assignee_id = models.CharField(max_length=100, blank=True)
    reviewer_id = models.CharField(max_length=100, blank=True)
    due_date = models.DateField(null=True, blank=True)
    estimate = models.PositiveIntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["project", "task_key"],
                name="unique_task_key_per_project",
            )
        ]

    def __str__(self):
        return f"{self.task_key} - {self.title}"


class Handoff(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    task = models.ForeignKey(
        Task,
        on_delete=models.CASCADE,
        related_name="handoffs",
    )
    assigned_by = models.CharField(max_length=100)
    assigned_to = models.CharField(max_length=100)
    note = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class Comment(models.Model):
    class Visibility(models.TextChoices):
        PUBLIC = "PUBLIC", "Public"
        INTERNAL = "INTERNAL", "Internal"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    task = models.ForeignKey(
        Task,
        on_delete=models.CASCADE,
        related_name="comments",
    )
    member_id = models.CharField(max_length=100)
    content = models.TextField()
    visibility = models.CharField(
        max_length=20,
        choices=Visibility.choices,
        default=Visibility.PUBLIC,
    )
    created_at = models.DateTimeField(auto_now_add=True)


class Activity(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    task = models.ForeignKey(
        Task,
        on_delete=models.CASCADE,
        related_name="activities",
    )
    member_id = models.CharField(max_length=100, blank=True)
    action = models.CharField(max_length=100)
    details = models.JSONField(default=dict, blank=True)
    link = models.URLField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
class MemberCache(models.Model):
    member_id = models.CharField(max_length=100, primary_key=True)
    email = models.EmailField()
    name = models.CharField(max_length=255)
    avatar_url = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.name} ({self.member_id})"


class ProjectIntegration(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.OneToOneField(Project, on_delete=models.CASCADE, related_name="integration")
    github_repository = models.CharField(max_length=200, blank=True)
    github_token_encrypted = models.TextField(blank=True)
    webhook_secret_encrypted = models.TextField(blank=True)
    ai_enabled = models.BooleanField(default=False)
    groq_api_key_encrypted = models.TextField(blank=True)
    groq_model = models.CharField(max_length=150, default="openai/gpt-oss-20b")
    updated_at = models.DateTimeField(auto_now=True)


class PullRequestReview(models.Model):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        RUNNING = "RUNNING", "Running"
        COMPLETED = "COMPLETED", "Completed"
        FAILED = "FAILED", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="pull_request_reviews")
    task = models.ForeignKey(Task, on_delete=models.SET_NULL, null=True, blank=True, related_name="pull_request_reviews")
    repository = models.CharField(max_length=200)
    pull_request_number = models.PositiveIntegerField()
    head_sha = models.CharField(max_length=64)
    delivery_id = models.CharField(max_length=200, blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    summary = models.TextField(blank=True)
    comment_url = models.URLField(blank=True)
    error_message = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["project", "repository", "pull_request_number", "head_sha"], name="unique_project_pr_commit_review")
        ]
