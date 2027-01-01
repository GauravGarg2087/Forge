import amqp from "amqplib";
import { query } from "../database/pool.js";
import { removeMemberFromWorkspace } from "../websocket/websocketServer.js";

export async function startMemberConsumer(): Promise<void> {
    const rabbitUrl = process.env.RABBITMQ_URL;

    if (!rabbitUrl) {
        throw new Error("RABBITMQ_URL is not configured");
    }

    const connection = await amqp.connect(rabbitUrl);
    const channel = await connection.createChannel();

    await channel.assertExchange("forge.events", "topic", {
        durable: true,
    });

    const queue = await channel.assertQueue("chat.member.events", {
        durable: true,
    });

    await channel.bindQueue(
        queue.queue,
        "forge.events",
        "member.*"
    );
    await channel.bindQueue(queue.queue, "forge.events", "workspace.membership.revoked");
    await channel.bindQueue(queue.queue, "forge.events", "workspace.deleted");

    await channel.prefetch(1);

    await channel.consume(queue.queue, async (message) => {
        if (!message) return;

        try {
            const event = JSON.parse(message.content.toString());

            if (event.event_type === "WorkspaceMembershipRevoked") {
                const { workspace_id, member_id } = event;
                if (typeof workspace_id !== "string" || typeof member_id !== "string") {
                    throw new Error("Invalid workspace membership event");
                }
                removeMemberFromWorkspace(workspace_id, member_id);
                channel.ack(message);
                return;
            }

            if (event.event_type === "WorkspaceDeleted") {
                const workspaceId = event.workspace_id;
                if (typeof workspaceId !== "string") throw new Error("Invalid workspace deletion event");
                await query("DELETE FROM channels WHERE workspace_id = $1", [workspaceId]);
                channel.ack(message);
                return;
            }

            const { member_id, email, name, avatar_url, is_active } = event;

            if (
                typeof member_id !== "string" || member_id.length < 1 || member_id.length > 100 ||
                typeof email !== "string" || email.length < 1 || email.length > 255 ||
                typeof name !== "string" || name.length < 1 || name.length > 255 ||
                (avatar_url !== undefined && typeof avatar_url !== "string") ||
                (is_active !== undefined && typeof is_active !== "boolean")
            ) {
                throw new Error("Invalid member event");
            }

            await query(
                `INSERT INTO member_cache
                    (member_id, email, name, avatar_url, is_active)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (member_id)
                 DO UPDATE SET
                    email = EXCLUDED.email,
                    name = EXCLUDED.name,
                    avatar_url = EXCLUDED.avatar_url,
                    is_active = EXCLUDED.is_active,
                    updated_at = NOW()`,
                [
                    member_id,
                    email,
                    name,
                    avatar_url ?? "",
                    is_active ?? true,
                ]
            );

            console.log(`Updated Chat member cache: ${member_id}`);
            channel.ack(message);
        } catch (error) {
            console.error("Could not process member event:", error);
            channel.nack(message, false, false);
        }
    });

    console.log("Chat is listening for member events...");
}
