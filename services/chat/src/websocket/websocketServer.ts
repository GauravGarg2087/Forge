
import { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { pool } from "../database/pool.js";

interface Client {
    memberId: string | null;
    channels: Set<string>;
}

const clients = new Map<WebSocket, Client>();

function broadcastPresence(
    channelId: string,
    memberId: string,
    status: "online" | "offline"
): void {
    const event = JSON.stringify({
        type: "presence",
        channel_id: channelId,
        member_id: memberId,
        status,
    });

    for (const [recipient, recipientClient] of clients) {
        if (
            recipient.readyState === WebSocket.OPEN &&
            recipientClient.memberId !== memberId &&
            recipientClient.channels.has(channelId)
        ) {
            recipient.send(event);
        }
    }
}

// Remove all active WebSocket subscriptions for a removed member.
export function removeMemberFromChannel(
    channelId: string,
    memberId: string
): void {
    for (const [ws, client] of clients) {
        if (
            client.memberId !== memberId ||
            !client.channels.has(channelId)
        ) {
            continue;
        }

        client.channels.delete(channelId);

        if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
                type: "removed_from_channel",
                channel_id: channelId,
            }));
        }
    }

    const stillOnline = [...clients.values()].some(
        (client) =>
            client.memberId === memberId &&
            client.channels.has(channelId)
    );

    if (!stillOnline) {
        broadcastPresence(channelId, memberId, "offline");
    }
}

export function setupWebSocketServer(server: Server): void {
    const wss = new WebSocketServer({
        server,
        path: "/ws",
    });

    wss.on("connection", (ws) => {
        clients.set(ws, {
            memberId: null,
            channels: new Set(),
        });

        console.log("New WebSocket connection");

        ws.on("message", async (rawData) => {
            try {
                const data = JSON.parse(rawData.toString());
                const client = clients.get(ws);

                if (!client) return;

                // Join a channel
                if (data.type === "join") {
                    const { channel_id, member_id } = data;

                    if (
                        typeof channel_id !== "string" ||
                        typeof member_id !== "string"
                    ) {
                        ws.send(JSON.stringify({
                            type: "error",
                            message: "Invalid join request",
                        }));
                        return;
                    }

                    // Prevent changing identity on an existing connection
                    if (
                        client.memberId !== null &&
                        client.memberId !== member_id
                    ) {
                        ws.send(JSON.stringify({
                            type: "error",
                            message: "Connection already belongs to another member",
                        }));
                        return;
                    }

                    const membership = await pool.query(
                        `SELECT 1
                         FROM channel_members
                         WHERE channel_id = $1::uuid
                           AND member_id = $2::varchar`,
                        [channel_id, member_id]
                    );

                    if (membership.rows.length === 0) {
                        ws.send(JSON.stringify({
                            type: "error",
                            message: "Not a member of this channel",
                        }));
                        return;
                    }

                    const alreadyJoined = client.channels.has(channel_id);

                    const alreadyOnline = [...clients.values()].some(
                        (other) =>
                            other !== client &&
                            other.memberId === member_id &&
                            other.channels.has(channel_id)
                    );

                    client.memberId = member_id;
                    client.channels.add(channel_id);

                    if (!alreadyOnline && !alreadyJoined) {
                        broadcastPresence(channel_id, member_id, "online");
                    }

                    ws.send(JSON.stringify({
                        type: "joined",
                        channel_id,
                    }));

                    return;
                }

                // Broadcast typing status
                if (data.type === "typing") {
                    const { channel_id, is_typing } = data;

                    if (
                        !client.memberId ||
                        typeof channel_id !== "string" ||
                        typeof is_typing !== "boolean" ||
                        !client.channels.has(channel_id)
                    ) {
                        ws.send(JSON.stringify({
                            type: "error",
                            message: "Invalid typing request",
                        }));
                        return;
                    }

                    for (const [recipient, recipientClient] of clients) {
                        if (
                            recipient !== ws &&
                            recipient.readyState === WebSocket.OPEN &&
                            recipientClient.channels.has(channel_id)
                        ) {
                            recipient.send(JSON.stringify({
                                type: "typing",
                                channel_id,
                                member_id: client.memberId,
                                is_typing,
                            }));
                        }
                    }

                    return;
                }

                // Send a real-time message
                if (data.type === "send_message") {
                    const { channel_id, content } = data;

                    if (
                        !client.memberId ||
                        typeof channel_id !== "string" ||
                        typeof content !== "string" ||
                        content.trim().length === 0 ||
                        !client.channels.has(channel_id)
                    ) {
                        ws.send(JSON.stringify({
                            type: "error",
                            message: "Invalid message request",
                        }));
                        return;
                    }

                    const result = await pool.query(
                        `INSERT INTO messages (channel_id, sender_id, content)
                         SELECT $1::uuid, $2::varchar, $3::text
                         WHERE EXISTS (
                             SELECT 1
                             FROM channel_members
                             WHERE channel_id = $1::uuid
                               AND member_id = $2::varchar
                         )
                         RETURNING id, channel_id, sender_id, content, created_at`,
                        [channel_id, client.memberId, content.trim()]
                    );

                    if (result.rows.length === 0) {
                        ws.send(JSON.stringify({
                            type: "error",
                            message: "Channel membership no longer exists",
                        }));
                        return;
                    }

                    const message = {
                        type: "new_message",
                        message: result.rows[0],
                    };

                    // Broadcast to connected members of this channel
                    for (const [recipient, recipientClient] of clients) {
                        if (
                            recipient.readyState === WebSocket.OPEN &&
                            recipientClient.channels.has(channel_id)
                        ) {
                            recipient.send(JSON.stringify(message));
                        }
                    }
                }
            } catch (error) {
                console.error("WebSocket message error:", error);

                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({
                        type: "error",
                        message: "Could not process request",
                    }));
                }
            }
        });

        // Handle disconnection and offline presence
        ws.on("close", () => {
            const client = clients.get(ws);

            if (client?.memberId) {
                const memberId = client.memberId;
                const channels = [...client.channels];

                clients.delete(ws);

                for (const channelId of channels) {
                    const stillOnline = [...clients.values()].some(
                        (other) =>
                            other.memberId === memberId &&
                            other.channels.has(channelId)
                    );

                    if (!stillOnline) {
                        broadcastPresence(channelId, memberId, "offline");
                    }
                }
            } else {
                clients.delete(ws);
            }

            console.log("WebSocket connection closed");
        });

        ws.on("error", (error) => {
            console.error("WebSocket error:", error);
        });
    });

    console.log("WebSocket server listening at /ws");
}
