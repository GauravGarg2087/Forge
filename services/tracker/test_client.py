import grpc

from tracker.v1 import tracker_pb2, tracker_pb2_grpc


PROJECT_ID = "cd277572-e7bd-42a9-892c-dc9217b307c3"


def main():
    channel = grpc.insecure_channel("localhost:50052")
    stub = tracker_pb2_grpc.TrackerServiceStub(channel)

    # List tasks
    response = stub.ListTasks(
        tracker_pb2.ListTasksRequest(project_id=PROJECT_ID)
    )

    print("\n--- Existing Tasks ---")
    for task in response.tasks:
        print(task.task_key, "-", task.title)

    task_id = response.tasks[0].id

    # Retrieve task
    result = stub.GetTask(
        tracker_pb2.GetTaskRequest(task_id=task_id)
    )

    print("\n--- Retrieved Task ---")
    print("Title:", result.task.title)
    print("Status:", result.task.status)

    # Update task
    updated = stub.UpdateTask(
        tracker_pb2.UpdateTaskRequest(
            task_id=task_id,
            status="IN_PROGRESS",
        )
    )

    print("\n--- Updated Task ---")
    print("Title:", updated.task.title)
    print("Status:", updated.task.status)

    channel.close()


if __name__ == "__main__":
    main()
