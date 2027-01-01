import json
import os
import sys
from pathlib import Path

import django
import pika

BASE_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE_DIR))

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from tasks.models import MemberCache, Project


def handle_member_event(ch, method, properties, body):
    try:
        event = json.loads(body)

        member_id = event["member_id"]

        MemberCache.objects.update_or_create(
            member_id=member_id,
            defaults={
                "email": event["email"],
                "name": event["name"],
                "avatar_url": event.get("avatar_url", ""),
                "is_active": event.get("is_active", True),
            },
        )

        print(f"Updated member cache: {member_id}")
        ch.basic_ack(delivery_tag=method.delivery_tag)

    except Exception as error:
        print(f"Could not process member event: {error}")
        ch.basic_nack(
            delivery_tag=method.delivery_tag,
            requeue=False,
        )


def handle_workspace_event(ch, method, properties, body):
    try:
        event = json.loads(body)
        if event.get("event_type") == "WorkspaceDeleted":
            Project.objects.filter(workspace_id=event["workspace_id"]).delete()
        ch.basic_ack(delivery_tag=method.delivery_tag)
    except Exception as error:
        print(f"Could not process workspace event: {error}")
        ch.basic_nack(delivery_tag=method.delivery_tag, requeue=False)


def main():
    rabbit_url = os.getenv(
        "FORGE_RABBITMQ_URL",
        "amqp://forge:forge_dev_password@localhost:5672/"
    )

    connection = pika.BlockingConnection(
        pika.URLParameters(rabbit_url)
    )

    channel = connection.channel()

    channel.exchange_declare(
        exchange="forge.events",
        exchange_type="topic",
        durable=True,
    )

    channel.queue_declare(
        queue="tracker.member.events",
        durable=True,
    )

    channel.queue_bind(
        exchange="forge.events",
        queue="tracker.member.events",
        routing_key="member.*",
    )

    channel.basic_qos(prefetch_count=1)

    channel.queue_bind(
        exchange="forge.events",
        queue="tracker.member.events",
        routing_key="workspace.deleted",
    )

    def on_message(ch, method, properties, body):
        if method.routing_key == "workspace.deleted":
            handle_workspace_event(ch, method, properties, body)
        else:
            handle_member_event(ch, method, properties, body)

    channel.basic_consume(
        queue="tracker.member.events",
        on_message_callback=on_message,
    )

    print("Tracker is listening for member events...")
    channel.start_consuming()


if __name__ == "__main__":
    main()
