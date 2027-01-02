import os
import re
import sys
import json
from datetime import date
from concurrent import futures

import django
import grpc
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from tasks.models import Activity, Comment, Handoff, Project, Task, ProjectIntegration, PullRequestReview, ProjectMembership
from tasks.secret_crypto import encrypt_secret, decrypt_secret
from tracker.v1 import tracker_pb2, tracker_pb2_grpc


class TrackerService(tracker_pb2_grpc.TrackerServiceServicer):

    def parse_due_date(self, value):
        if not value:
            return None
        try:
            return date.fromisoformat(value)
        except ValueError as error:
            raise ValueError("due_date must use YYYY-MM-DD") from error

    def project_to_proto(self, project):
        return tracker_pb2.Project(
            id=str(project.id),
            name=project.name,
            key=project.key,
            description=project.description,
            lead_id=project.lead_id,
            is_active=project.status == Project.Status.ACTIVE,
            github_repo=project.github_repo,
            workspace_id=project.workspace_id,
            status=project.status,
            created_at=project.created_at.isoformat(),
            task_count=project.tasks.count(),
        )

    def ListProjects(self, request, context):
        if not request.workspace_id:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "workspace_id is required")
        projects = Project.objects.filter(workspace_id=request.workspace_id).order_by("name")
        return tracker_pb2.ListProjectsResponse(
            projects=[self.project_to_proto(project) for project in projects]
        )

    def CreateProject(self, request, context):
        name = request.name.strip()
        key = request.key.strip().upper()

        if not name:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Project name is required")
        if not request.workspace_id:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "workspace_id is required")
        if not re.fullmatch(r"[A-Z][A-Z0-9]{1,9}", key):
            context.abort(
                grpc.StatusCode.INVALID_ARGUMENT,
                "Project key must be 2-10 letters or digits and start with a letter",
            )
        if Project.objects.filter(key=key).exists():
            context.abort(grpc.StatusCode.ALREADY_EXISTS, "Project key already exists")

        project = Project.objects.create(
            name=name,
            key=key,
            description=request.description.strip(),
            github_repo=request.github_repo.strip(),
            lead_id=request.lead_id.strip(),
            workspace_id=request.workspace_id,
        )
        return tracker_pb2.CreateProjectResponse(project=self.project_to_proto(project))

    def GetProject(self, request, context):
        try:
            if not request.workspace_id:
                context.abort(grpc.StatusCode.INVALID_ARGUMENT, "workspace_id is required")
            project = Project.objects.get(id=request.project_id, workspace_id=request.workspace_id)
        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")
        except ValidationError:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid project ID")

        if request.workspace_id and project.workspace_id != request.workspace_id:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")

        return tracker_pb2.GetProjectResponse(project=self.project_to_proto(project))

    def task_to_proto(self, task):
        return tracker_pb2.Task(
            id=str(task.id),
            project_id=str(task.project_id),
            task_key=task.task_key,
            title=task.title,
            description=task.description,
            status=task.status,
            priority=task.priority,
            assignee_id=task.assignee_id,
            reviewer_id=task.reviewer_id,
            due_date=task.due_date.isoformat() if task.due_date else "",
        )

    def comment_to_proto(self, comment):
        return tracker_pb2.Comment(
            id=str(comment.id),
            task_id=str(comment.task_id),
            member_id=comment.member_id,
            content=comment.content,
            visibility=comment.visibility,
            created_at=comment.created_at.isoformat(),
        )

    def activity_to_proto(self, activity):
        return tracker_pb2.Activity(
            id=str(activity.id),
            task_id=str(activity.task_id),
            member_id=activity.member_id,
            action=activity.action,
            details_json=json.dumps(activity.details),
            link=activity.link,
            created_at=activity.created_at.isoformat(),
        )

    def UpdateProject(self, request, context):
        if not request.workspace_id:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "workspace_id is required")

        name = request.name.strip()
        key = request.key.strip().upper()
        github_repo = request.github_repo.strip()

        if not name or len(name) > 150:
            context.abort(
                grpc.StatusCode.INVALID_ARGUMENT,
                "Project name must be between 1 and 150 characters",
            )

        if not re.fullmatch(r"[A-Z][A-Z0-9]{1,9}", key):
            context.abort(
                grpc.StatusCode.INVALID_ARGUMENT,
                "Project key must be 2-10 letters or digits and start with a letter",
            )

        try:
            project = Project.objects.get(
                id=request.project_id,
                workspace_id=request.workspace_id,
            )
        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")
        except ValidationError:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid project ID")

        if Project.objects.filter(key=key).exclude(id=project.id).exists():
            context.abort(grpc.StatusCode.ALREADY_EXISTS, "Project key already exists")

        # Keep the GitHub integration repository synchronized with the project.
        integration = ProjectIntegration.objects.filter(project=project).first()

        integration_repository = github_repo.lower().removesuffix("/")

        if "github.com/" in integration_repository:
            integration_repository = integration_repository.split("github.com/", 1)[1]

        integration_repository = integration_repository.removesuffix(".git")

        if integration and integration_repository:
            if (
                len(integration_repository) > 200
                or integration_repository.count("/") != 1
                or not re.fullmatch(
                    r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+",
                    integration_repository,
                )
            ):
                context.abort(
                    grpc.StatusCode.INVALID_ARGUMENT,
                    "Invalid GitHub repository",
                )

        project.name = name
        project.key = key
        project.description = request.description.strip()
        project.github_repo = github_repo
        project.lead_id = request.lead_id.strip()

        try:
            with transaction.atomic():
                project.save(
                    update_fields=[
                        "name",
                        "key",
                        "description",
                        "github_repo",
                        "lead_id",
                    ]
                )

                if integration:
                    integration.github_repository = integration_repository

                    if not integration_repository:
                        integration.ai_enabled = False

                    integration.save(
                        update_fields=[
                            "github_repository",
                            "ai_enabled",
                            "updated_at",
                        ]
                    )

        except IntegrityError:
            context.abort(
                grpc.StatusCode.ALREADY_EXISTS,
                "Project key already exists",
            )

        return tracker_pb2.UpdateProjectResponse(
            project=self.project_to_proto(project)
        )

    def DeleteProject(self, request, context):
        if not request.workspace_id:
            context.abort(
                grpc.StatusCode.INVALID_ARGUMENT,
                "workspace_id is required",
            )

        try:
            project = Project.objects.get(
                id=request.project_id,
                workspace_id=request.workspace_id,
            )
        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")
        except ValidationError:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid project ID")

        with transaction.atomic():
            project.delete()

        return tracker_pb2.DeleteProjectResponse(success=True)

    def CreateTask(self, request, context):
        try:
            project = Project.objects.get(id=request.project_id, workspace_id=request.workspace_id)

            last_task = Task.objects.filter(
                project=project
            ).order_by("-created_at").first()

            next_number = 1
            if last_task:
                try:
                    next_number = int(last_task.task_key.split("-")[-1]) + 1
                except ValueError:
                    pass

            task = Task.objects.create(
                project=project,
                task_key=f"{project.key}-{next_number}",
                title=request.title,
                description=request.description,
                priority=request.priority or Task.Priority.MEDIUM,
                assignee_id=request.assignee_id,
                due_date=self.parse_due_date(request.due_date),
            )
            Activity.objects.create(
                task=task,
                member_id=request.member_id,
                action="created",
                details={"task_key": task.task_key, "title": task.title},
            )

            return tracker_pb2.CreateTaskResponse(
                task=self.task_to_proto(task)
            )

        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")
        except ValueError as error:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, str(error))
        except Exception as error:
            context.abort(grpc.StatusCode.INTERNAL, str(error))

    def ListTasks(self, request, context):
        try:
            if not request.workspace_id:
                context.abort(grpc.StatusCode.INVALID_ARGUMENT, "workspace_id is required")
            tasks = Task.objects.filter(project__workspace_id=request.workspace_id)

            if request.project_id:
                tasks = tasks.filter(project_id=request.project_id)
            if request.status:
                tasks = tasks.filter(status=request.status)
            if request.assignee_id:
                tasks = tasks.filter(assignee_id=request.assignee_id)
            if request.query:
                tasks = tasks.filter(
                    Q(title__icontains=request.query)
                    | Q(description__icontains=request.query)
                    | Q(task_key__icontains=request.query)
                )

            return tracker_pb2.ListTasksResponse(
                tasks=[self.task_to_proto(task) for task in tasks]
            )

        except Exception as error:
            context.abort(grpc.StatusCode.INTERNAL, str(error))

    def GetTask(self, request, context):
        try:
            task = Task.objects.get(id=request.task_id)

            return tracker_pb2.GetTaskResponse(
                task=self.task_to_proto(task)
            )

        except Task.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Task not found")
        except Exception as error:
            context.abort(grpc.StatusCode.INTERNAL, str(error))

    def UpdateTask(self, request, context):
        try:
            task = Task.objects.get(id=request.task_id)
            previous = {
                "title": task.title,
                "description": task.description,
                "status": task.status,
                "priority": task.priority,
                "assignee_id": task.assignee_id,
                "due_date": task.due_date.isoformat() if task.due_date else "",
            }

            for field in ("title", "description", "status", "priority", "assignee_id"):
                if request.HasField(field):
                    setattr(task, field, getattr(request, field))

            if request.HasField("due_date"):
                task.due_date = self.parse_due_date(request.due_date)

            task.save()
            current = {
                "title": task.title,
                "description": task.description,
                "status": task.status,
                "priority": task.priority,
                "assignee_id": task.assignee_id,
                "due_date": task.due_date.isoformat() if task.due_date else "",
            }
            changes = {
                field: {"from": previous[field], "to": current[field]}
                for field in previous
                if previous[field] != current[field]
            }
            if changes:
                Activity.objects.create(
                    task=task,
                    member_id=request.member_id,
                    action="updated",
                    details=changes,
                )

            return tracker_pb2.UpdateTaskResponse(
                task=self.task_to_proto(task)
            )

        except Task.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Task not found")
        except ValueError as error:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, str(error))
        except Exception as error:
            context.abort(grpc.StatusCode.INTERNAL, str(error))
    def DeleteTask(self, request, context):
        try:
            task = Task.objects.get(id=request.task_id)
            task.delete()

            return tracker_pb2.DeleteTaskResponse(
                success=True
            )

        except Task.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Task not found")
        except Exception as error:
            context.abort(grpc.StatusCode.INTERNAL, str(error))

    def ListComments(self, request, context):
        try:
            task = Task.objects.get(id=request.task_id)
        except Task.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Task not found")
        except ValidationError:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid task ID")

        comments = task.comments.order_by("created_at", "id")
        return tracker_pb2.ListCommentsResponse(
            comments=[self.comment_to_proto(comment) for comment in comments]
        )

    def CreateComment(self, request, context):
        content = request.content.strip()
        visibility = request.visibility or Comment.Visibility.PUBLIC
        if not content:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Comment content is required")
        if visibility not in Comment.Visibility.values:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid comment visibility")
        try:
            task = Task.objects.get(id=request.task_id)
        except Task.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Task not found")
        except ValidationError:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid task ID")

        comment = Comment.objects.create(
            task=task,
            member_id=request.member_id,
            content=content,
            visibility=visibility,
        )
        Activity.objects.create(
            task=task,
            member_id=request.member_id,
            action="commented",
            details={"comment_id": str(comment.id)},
        )
        return tracker_pb2.CreateCommentResponse(comment=self.comment_to_proto(comment))

    def ListActivities(self, request, context):
        try:
            task = Task.objects.get(id=request.task_id)
        except Task.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Task not found")
        except ValidationError:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid task ID")

        activities = task.activities.order_by("created_at", "id")
        return tracker_pb2.ListActivitiesResponse(
            activities=[self.activity_to_proto(activity) for activity in activities]
        )

    def HandoffTask(self, request, context):
        assigned_to = request.assigned_to.strip()
        if not assigned_to:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "assigned_to is required")
        try:
            task = Task.objects.get(id=request.task_id)
        except Task.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Task not found")
        except ValidationError:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid task ID")

        handoff = Handoff.objects.create(
            task=task,
            assigned_by=request.assigned_by,
            assigned_to=assigned_to,
            note=request.note.strip(),
        )
        previous_assignee = task.assignee_id
        task.assignee_id = assigned_to
        task.save(update_fields=["assignee_id", "updated_at"])
        Activity.objects.create(
            task=task,
            member_id=request.assigned_by,
            action="handed_off",
            details={
                "from": previous_assignee,
                "to": assigned_to,
                "note": handoff.note,
            },
        )
        return tracker_pb2.HandoffTaskResponse(
            task=self.task_to_proto(task),
            handoff_id=str(handoff.id),
        )

    def integration_to_proto(self, integration):
        project = integration.project
        return tracker_pb2.ProjectIntegrationConfig(
            project_id=str(project.id),
            workspace_id=project.workspace_id,
            github_repository=integration.github_repository,
            ai_enabled=integration.ai_enabled,
            groq_model=integration.groq_model,
            github_token_configured=bool(integration.github_token_encrypted),
            webhook_secret_configured=bool(integration.webhook_secret_encrypted),
            groq_api_key_configured=bool(integration.groq_api_key_encrypted),
        )

    def GetProjectIntegration(self, request, context):
        try:
            project = Project.objects.get(id=request.project_id, workspace_id=request.workspace_id)
            integration, _ = ProjectIntegration.objects.get_or_create(project=project)
            return tracker_pb2.GetProjectIntegrationResponse(integration=self.integration_to_proto(integration))
        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")

    def UpdateProjectIntegration(self, request, context):
        try:
            project = Project.objects.get(id=request.project_id, workspace_id=request.workspace_id)
        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")
        repository = request.github_repository.strip().lower().removesuffix("/")
        if repository:
            if "github.com/" in repository:
                repository = repository.split("github.com/", 1)[1]
            if len(repository) > 200 or repository.count("/") != 1:
                context.abort(grpc.StatusCode.INVALID_ARGUMENT, "github_repository must be owner/repository or a GitHub URL")
            if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
                context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid GitHub repository")
        project.github_repo = repository
        project.save(update_fields=["github_repo"])
        integration, _ = ProjectIntegration.objects.get_or_create(project=project)
        integration.github_repository = repository
        integration.ai_enabled = bool(request.ai_enabled)
        integration.groq_model = request.groq_model.strip()[:150] or "openai/gpt-oss-20b"
        if request.github_token:
            integration.github_token_encrypted = encrypt_secret(request.github_token)
        if request.webhook_secret:
            integration.webhook_secret_encrypted = encrypt_secret(request.webhook_secret)
        if request.groq_api_key:
            integration.groq_api_key_encrypted = encrypt_secret(request.groq_api_key)
        if not repository:
            integration.ai_enabled = False
        integration.save()
        return tracker_pb2.UpdateProjectIntegrationResponse(integration=self.integration_to_proto(integration))

    def LookupProjectIntegration(self, request, context):
        repository = request.repository.strip().lower().removesuffix("/")
        try:
            integration = ProjectIntegration.objects.select_related("project").get(github_repository=repository, ai_enabled=True)
        except ProjectIntegration.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "No enabled project integration for repository")
        try:
            github_token = decrypt_secret(integration.github_token_encrypted)
            webhook_secret = decrypt_secret(integration.webhook_secret_encrypted)
            groq_api_key = decrypt_secret(integration.groq_api_key_encrypted)
        except RuntimeError as error:
            context.abort(grpc.StatusCode.FAILED_PRECONDITION, str(error))
        return tracker_pb2.LookupProjectIntegrationResponse(
            integration=self.integration_to_proto(integration),
            github_token=github_token,
            webhook_secret=webhook_secret,
            groq_api_key=groq_api_key,
        )

    def review_to_proto(self, review):
        return tracker_pb2.PullRequestReviewRecord(
            id=str(review.id), project_id=str(review.project_id),
            task_id=str(review.task_id_id) if review.task_id else "",
            repository=review.repository, pull_request_number=review.pull_request_number,
            head_sha=review.head_sha, delivery_id=review.delivery_id,
            status=review.status, summary=review.summary, comment_url=review.comment_url,
            error_message=review.error_message, created_at=review.created_at.isoformat(),
            updated_at=review.updated_at.isoformat(),
        )

    def LinkPullRequest(self, request, context):
        try:
            project = Project.objects.get(id=request.project_id, workspace_id=request.workspace_id)
        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")
        task = None
        if request.task_id:
            try:
                task = Task.objects.get(id=request.task_id, project=project)
            except (Task.DoesNotExist, ValidationError):
                context.abort(grpc.StatusCode.NOT_FOUND, "Task not found in project")
        review, created = PullRequestReview.objects.get_or_create(
            project=project, repository=request.repository.strip().lower(),
            pull_request_number=request.pull_request_number, head_sha=request.head_sha,
            defaults={"task": task, "status": PullRequestReview.Status.PENDING},
        )
        if not created and task and review.task_id != task.id:
            review.task = task
            review.save(update_fields=["task", "updated_at"])
        return tracker_pb2.LinkPullRequestResponse(review=self.review_to_proto(review))

    def ListPullRequestReviews(self, request, context):
        try:
            project = Project.objects.get(id=request.project_id, workspace_id=request.workspace_id)
        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")
        reviews = PullRequestReview.objects.filter(project=project).order_by("-created_at")
        if request.task_id:
            reviews = reviews.filter(task_id=request.task_id)
        return tracker_pb2.ListPullRequestReviewsResponse(reviews=[self.review_to_proto(review) for review in reviews])

    def UpdatePullRequestReview(self, request, context):
        try:
            project = Project.objects.get(id=request.project_id, workspace_id=request.workspace_id)
        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")
        try:
            review = PullRequestReview.objects.get(
                project=project, repository=request.repository.strip().lower(),
                pull_request_number=request.pull_request_number, head_sha=request.head_sha,
            )
        except PullRequestReview.DoesNotExist:
            review = PullRequestReview.objects.create(
                project=project, repository=request.repository.strip().lower(),
                pull_request_number=request.pull_request_number, head_sha=request.head_sha,
                status=PullRequestReview.Status.PENDING,
            )
        if request.delivery_id:
            review.delivery_id = request.delivery_id
        if request.status in PullRequestReview.Status.values:
            review.status = request.status
        review.summary = request.summary[:5000]
        review.comment_url = request.comment_url[:200]
        review.error_message = request.error_message[:5000]
        review.save()
        return tracker_pb2.UpdatePullRequestReviewResponse(review=self.review_to_proto(review))

    def ListProjectMemberships(self, request, context):
        try:
            project = Project.objects.get(id=request.project_id, workspace_id=request.workspace_id)
        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")
        memberships = ProjectMembership.objects.filter(project=project).order_by("joined_at")
        return tracker_pb2.ListProjectMembershipsResponse(memberships=[tracker_pb2.ProjectMembershipRecord(member_id=item.member_id, role=item.role, joined_at=item.joined_at.isoformat()) for item in memberships])

    def UpdateProjectMembership(self, request, context):
        try:
            project = Project.objects.get(id=request.project_id, workspace_id=request.workspace_id)
        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")
        if request.role not in {"MENTOR", "DEVELOPER", "PROJECT_ADMIN", "NONE"}:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid project role")
        if request.role == "NONE":
            deleted, _ = ProjectMembership.objects.filter(project=project, member_id=request.member_id).delete()
            if not deleted:
                context.abort(grpc.StatusCode.NOT_FOUND, "Project membership not found")
            return tracker_pb2.UpdateProjectMembershipResponse(membership=tracker_pb2.ProjectMembershipRecord(member_id=request.member_id, role="NONE", joined_at=""))
        membership, _ = ProjectMembership.objects.update_or_create(project=project, member_id=request.member_id, defaults={"role": request.role})
        return tracker_pb2.UpdateProjectMembershipResponse(membership=tracker_pb2.ProjectMembershipRecord(member_id=membership.member_id, role=membership.role, joined_at=membership.joined_at.isoformat()))
def serve():
    server = grpc.server(futures.ThreadPoolExecutor(max_workers=10))

    tracker_pb2_grpc.add_TrackerServiceServicer_to_server(
        TrackerService(), server
    )

    server.add_insecure_port("[::]:50052")
    server.start()

    print("Tracker gRPC Service is running on port 50052")

    server.wait_for_termination()


if __name__ == "__main__":
    serve()

