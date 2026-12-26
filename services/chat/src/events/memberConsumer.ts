import amqp from "amqplib";
import { query } from "../database/pool.js";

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

    await channel.prefetch(1);

    await channel.consume(queue.queue, async (message) => {
        if (!message) return;

        try {
            const event = JSON.parse(message.content.toString());

            const { member_id, email, name, avatar_url, is_active } = event;

            if (!member_id || !email || !name) {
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
