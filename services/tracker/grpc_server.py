import os
import sys
from concurrent import futures

import django
import grpc

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from tasks.models import Project, Task
from tracker.v1 import tracker_pb2, tracker_pb2_grpc


class TrackerService(tracker_pb2_grpc.TrackerServiceServicer):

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
        )

    def CreateTask(self, request, context):
        try:
            project = Project.objects.get(id=request.project_id)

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
            )

            return tracker_pb2.CreateTaskResponse(
                task=self.task_to_proto(task)
            )

        except Project.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Project not found")
        except Exception as error:
            context.abort(grpc.StatusCode.INTERNAL, str(error))

    def ListTasks(self, request, context):
        try:
            tasks = Task.objects.all()

            if request.project_id:
                tasks = tasks.filter(project_id=request.project_id)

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

            if request.title:
                task.title = request.title

            if request.description:
                task.description = request.description

            if request.status:
                task.status = request.status

            if request.priority:
                task.priority = request.priority

            if request.assignee_id:
                task.assignee_id = request.assignee_id

            task.save()

            return tracker_pb2.UpdateTaskResponse(
                task=self.task_to_proto(task)
            )

        except Task.DoesNotExist:
            context.abort(grpc.StatusCode.NOT_FOUND, "Task not found")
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

