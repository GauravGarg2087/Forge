from django.test import TestCase
from datetime import date
import os

from tasks.models import Comment, Project, ProjectIntegration, ProjectMembership, Task
from tracker.v1 import tracker_pb2
from grpc_server import TrackerService


class ProjectServiceTests(TestCase):
	def setUp(self):
		self.service = TrackerService()

	def test_create_project_returns_project_details(self):
		response = self.service.CreateProject(
			tracker_pb2.CreateProjectRequest(
				name="Forge Workspace",
				key="FORGE",
				description="Engineering projects",
				github_repo="https://github.com/example/forge",
				workspace_id=Project.LEGACY_WORKSPACE_ID,
			),
			None,
		)

		self.assertEqual(response.project.name, "Forge Workspace")
		self.assertEqual(response.project.key, "FORGE")
		self.assertEqual(response.project.status, Project.Status.ACTIVE)
		self.assertEqual(response.project.task_count, 0)

	def test_list_projects_returns_existing_projects(self):
		project = Project.objects.create(name="Forge", key="FORGE")

		response = self.service.ListProjects(
			tracker_pb2.ListProjectsRequest(workspace_id=Project.LEGACY_WORKSPACE_ID), None
		)

		self.assertEqual([item.id for item in response.projects], [str(project.id)])

	def test_get_project_returns_not_found_for_unknown_project(self):
		class TestContext:
			def abort(self, code, details):
				raise LookupError(details)

		with self.assertRaisesRegex(LookupError, "Project not found"):
			self.service.GetProject(
				tracker_pb2.GetProjectRequest(
					project_id="00000000-0000-0000-0000-000000000000",
					workspace_id=Project.LEGACY_WORKSPACE_ID,
				),
				TestContext(),
			)

	def test_update_project_changes_editable_fields(self):
		project = Project.objects.create(name="Old name", key="OLD", workspace_id=Project.LEGACY_WORKSPACE_ID)
		integration = ProjectIntegration.objects.create(project=project, github_repository="original-org/original-repo")
		response = self.service.UpdateProject(
			tracker_pb2.UpdateProjectRequest(
				project_id=str(project.id), workspace_id=Project.LEGACY_WORKSPACE_ID,
				name="New name", key="NEW", description="Updated details",
				github_repo="https://github.com/example/new.git", lead_id="FRG-LEAD",
			),
			None,
		)
		project.refresh_from_db()
		self.assertEqual(response.project.name, "New name")
		self.assertEqual(project.key, "NEW")
		self.assertEqual(project.description, "Updated details")
		self.assertEqual(project.github_repo, "https://github.com/example/new.git")
		self.assertEqual(project.lead_id, "FRG-LEAD")
		integration.refresh_from_db()
		self.assertEqual(integration.github_repository, "example/new")

	def test_delete_project_cascades_project_records(self):
		project = Project.objects.create(name="Delete me", key="DELETE", workspace_id=Project.LEGACY_WORKSPACE_ID)
		task = Task.objects.create(project=project, task_key="DELETE-1", title="Dependent task")
		Comment.objects.create(task=task, member_id="FRG-TEST", content="Dependent comment")
		ProjectMembership.objects.create(project=project, member_id="FRG-ADMIN", role="PROJECT_ADMIN")

		response = self.service.DeleteProject(
			tracker_pb2.DeleteProjectRequest(project_id=str(project.id), workspace_id=Project.LEGACY_WORKSPACE_ID),
			None,
		)

		self.assertTrue(response.success)
		self.assertFalse(Project.objects.filter(id=project.id).exists())
		self.assertFalse(Task.objects.filter(id=task.id).exists())
		self.assertFalse(Comment.objects.filter(task_id=task.id).exists())
		self.assertFalse(ProjectMembership.objects.filter(project_id=project.id).exists())

	def test_delete_project_is_workspace_scoped(self):
		project = Project.objects.create(name="Private", key="PRIVATE", workspace_id="workspace-one")
		class TestContext:
			def abort(self, code, details):
				raise LookupError(details)
		with self.assertRaisesRegex(LookupError, "Project not found"):
			self.service.DeleteProject(
				tracker_pb2.DeleteProjectRequest(project_id=str(project.id), workspace_id="workspace-two"),
				TestContext(),
			)
		self.assertTrue(Project.objects.filter(id=project.id).exists())

	def test_task_update_sets_and_clears_assignment_and_due_date(self):
		project = Project.objects.create(name="Forge", key="FORGE")
		task = Task.objects.create(
			project=project,
			task_key="FORGE-1",
			title="Prepare release",
			description="Existing description",
			assignee_id="member-001",
			due_date=date(2026, 12, 30),
		)

		response = self.service.UpdateTask(
			tracker_pb2.UpdateTaskRequest(
				task_id=str(task.id),
				description="",
				assignee_id="",
				due_date="",
			),
			None,
		)

		self.assertEqual(response.task.assignee_id, "")
		self.assertEqual(response.task.description, "")
		self.assertEqual(response.task.due_date, "")
		activities = self.service.ListActivities(
			tracker_pb2.ListActivitiesRequest(task_id=str(task.id)),
			None,
		)
		self.assertEqual(activities.activities[0].action, "updated")

	def test_create_task_accepts_due_date(self):
		project = Project.objects.create(name="Forge", key="FORGE")

		response = self.service.CreateTask(
			tracker_pb2.CreateTaskRequest(
				project_id=str(project.id),
				workspace_id=Project.LEGACY_WORKSPACE_ID,
				title="Prepare release",
				due_date="2026-12-30",
			),
			None,
		)

		self.assertEqual(response.task.due_date, "2026-12-30")
		activities = self.service.ListActivities(
			tracker_pb2.ListActivitiesRequest(task_id=response.task.id),
			None,
		)
		self.assertEqual(activities.activities[0].action, "created")

	def test_comments_are_listed_and_recorded_in_activity(self):
		project = Project.objects.create(name="Forge", key="FORGE")
		task = Task.objects.create(project=project, task_key="FORGE-1", title="Discuss")

		created = self.service.CreateComment(
			tracker_pb2.CreateCommentRequest(
				task_id=str(task.id),
				member_id="member-001",
				content="  Looks good  ",
			),
			None,
		)
		comments = self.service.ListComments(
			tracker_pb2.ListCommentsRequest(task_id=str(task.id)),
			None,
		)
		activities = self.service.ListActivities(
			tracker_pb2.ListActivitiesRequest(task_id=str(task.id)),
			None,
		)

		self.assertEqual(created.comment.content, "Looks good")
		self.assertEqual(comments.comments[0].member_id, "member-001")
		self.assertEqual(activities.activities[0].action, "commented")

	def test_task_filters_and_handoff(self):
		project = Project.objects.create(name="Forge", key="FORGE")
		task = Task.objects.create(
			project=project,
			task_key="FORGE-1",
			title="Review deployment guide",
			description="Update launch steps",
			status=Task.Status.IN_PROGRESS,
		)
		filtered = self.service.ListTasks(
			tracker_pb2.ListTasksRequest(
				project_id=str(project.id),
				workspace_id=Project.LEGACY_WORKSPACE_ID,
				status=Task.Status.IN_PROGRESS,
				query="deployment",
			),
			None,
		)
		self.assertEqual([item.id for item in filtered.tasks], [str(task.id)])

		response = self.service.HandoffTask(
			tracker_pb2.HandoffTaskRequest(
				task_id=str(task.id),
				assigned_by="member-001",
				assigned_to="member-002",
				note="Please take the final review",
			),
			None,
		)
		self.assertEqual(response.task.assignee_id, "member-002")
		self.assertTrue(response.handoff_id)
		self.assertEqual(task.activities.latest("created_at").action, "handed_off")


class ProjectIntegrationTests(TestCase):
    def setUp(self):
        self.project = Project.objects.create(name="Integrated", key="INTEG", workspace_id=Project.LEGACY_WORKSPACE_ID)
        self.service = TrackerService()

    def test_project_integration_round_trip_hides_secret_values(self):
        os.environ.setdefault("FORGE_PROJECT_SECRET_KEY", "unit-test-project-secret-key")
        response = self.service.UpdateProjectIntegration(tracker_pb2.UpdateProjectIntegrationRequest(
            project_id=str(self.project.id), workspace_id=Project.LEGACY_WORKSPACE_ID,
            github_repository="example/integrated", ai_enabled=True,
            groq_model="openai/test-model", github_token="ghp-test-token",
            webhook_secret="webhook-test-secret", groq_api_key="gsk-test-key",
        ), None)
        self.assertTrue(response.integration.github_token_configured)
        self.assertTrue(response.integration.webhook_secret_configured)
        self.assertTrue(response.integration.groq_api_key_configured)
        lookup = self.service.LookupProjectIntegration(tracker_pb2.LookupProjectIntegrationRequest(repository="example/integrated"), None)
        self.assertEqual(lookup.github_token, "ghp-test-token")
        self.assertEqual(lookup.webhook_secret, "webhook-test-secret")
        self.assertEqual(lookup.groq_api_key, "gsk-test-key")

    def test_pull_request_review_is_unique_per_project_commit(self):
        first = self.service.LinkPullRequest(tracker_pb2.LinkPullRequestRequest(
            project_id=str(self.project.id), workspace_id=Project.LEGACY_WORKSPACE_ID,
            repository="example/integrated", pull_request_number=7,
            head_sha="0123456789abcdef0123456789abcdef01234567",
        ), None)
        second = self.service.LinkPullRequest(tracker_pb2.LinkPullRequestRequest(
            project_id=str(self.project.id), workspace_id=Project.LEGACY_WORKSPACE_ID,
            repository="example/integrated", pull_request_number=7,
            head_sha="0123456789abcdef0123456789abcdef01234567",
        ), None)
        self.assertEqual(first.review.id, second.review.id)

        updated = self.service.UpdatePullRequestReview(tracker_pb2.UpdatePullRequestReviewRequest(
            project_id=str(self.project.id), workspace_id=Project.LEGACY_WORKSPACE_ID,
            repository="example/integrated", pull_request_number=7,
            head_sha="0123456789abcdef0123456789abcdef01234567",
            status="COMPLETED", summary="Review summary", comment_url="https://github.com/example/integrated/pull/7#issuecomment-1",
        ), None)
        self.assertEqual(updated.review.status, "COMPLETED")
