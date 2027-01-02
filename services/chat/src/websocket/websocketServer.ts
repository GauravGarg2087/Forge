
import { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { pool } from "../database/pool.js";
import { consumeWebSocketTicket } from "../routes/authRoutes.js";

interface Client {
    memberId: string | null;
    workspaceId: string | null;
    authToken: string;
    channels: Set<string>;
}

const clients = new Map<WebSocket, Client>();

export function broadcastMessage(channelId: string, message: unknown, type = "new_message"): void {
    const event = JSON.stringify({ type, message });
    for (const [recipient, recipientClient] of clients) {
        if (recipient.readyState === WebSocket.OPEN && recipientClient.channels.has(channelId)) {
            recipient.send(event);
        }
    }
}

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

export function removeMemberFromWorkspace(workspaceId: string, memberId: string): void {
    for (const [ws, client] of clients) {
        if (client.workspaceId !== workspaceId || client.memberId !== memberId) continue;
        for (const channelId of client.channels) {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "removed_from_channel", channel_id: channelId }));
            }
        }
        client.channels.clear();
        ws.close(1008, "Workspace membership revoked");
    }
}

export function setupWebSocketServer(server: Server): WebSocketServer {
    const wss = new WebSocketServer({
        server,
        path: "/ws",
        maxPayload: 16 * 1024,
    });

    wss.on("connection", (ws, request) => {
        const url = new URL(request.url ?? "/ws", "http://localhost");
        const identity = consumeWebSocketTicket(url.searchParams.get("ticket"));
        if (!identity) {
            ws.close(1008, "Valid WebSocket ticket required");
            return;
        }

        clients.set(ws, {
            memberId: identity.memberId,
            workspaceId: identity.workspaceId,
            authToken: identity.authToken,
            channels: new Set(),
        });

        console.log("New WebSocket connection");

        ws.on("message", async (rawData) => {
            try {
                const data = JSON.parse(rawData.toString());
                const client = clients.get(ws);

                if (!client) return;
                if (!(await hasWorkspaceAccess(client))) {
                    ws.send(JSON.stringify({ type: "error", message: "Workspace access was revoked" }));
                    ws.close(1008, "Workspace access revoked");
                    return;
                }

                // Join a channel
                if (data.type === "join") {
                    const { channel_id, member_id } = data;

                    if (
                        typeof channel_id !== "string" ||
                        typeof member_id !== "string" ||
                        member_id !== client.memberId ||
                        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channel_id)
                    ) {
                        ws.send(JSON.stringify({
                            type: "error",
                            message: "Invalid join request",
                        }));
                        return;
                    }

                    const membership = await pool.query(
                                                `SELECT 1
                                                 FROM channel_members cm
                                                 JOIN channels c ON c.id = cm.channel_id
                                                 WHERE cm.channel_id = $1::uuid
                                                     AND cm.member_id = $2::varchar
                                                     AND c.workspace_id = $3`,
                                                [channel_id, member_id, client.workspaceId]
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
                        content.length > 10_000 ||
                        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channel_id) ||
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
                                                         SELECT 1 FROM channel_members cm
                                                         JOIN channels c ON c.id = cm.channel_id
                                                         WHERE cm.channel_id = $1::uuid
                                                             AND cm.member_id = $2::varchar
                                                             AND c.workspace_id = $4
                                                             AND (c.type <> 'GROUP' OR COALESCE(c.send_policy, 'EVERYONE') = 'EVERYONE'
                                                                        OR EXISTS (SELECT 1 FROM channel_group_admins ga
                                                                                             WHERE ga.channel_id = c.id AND ga.member_id = $2::varchar))
                         )
                         RETURNING id, channel_id, sender_id, content, created_at`,
                                                [channel_id, client.memberId, content.trim(), client.workspaceId]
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
                    return;
                }

                ws.send(JSON.stringify({
                    type: "error",
                    message: "Unsupported request type",
                }));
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
    return wss;
}

async function hasWorkspaceAccess(client: Client): Promise<boolean> {
    if (!client.workspaceId || !client.authToken) return false;
    try {
        const gatewayUrl = process.env.FORGE_GATEWAY_URL ?? "http://localhost:8080";
        const response = await fetch(new URL(`/workspace-access?workspace_id=${encodeURIComponent(client.workspaceId)}`, gatewayUrl), {
            headers: { Authorization: `Bearer ${client.authToken}` },
            signal: AbortSignal.timeout(3000),
        });
        return response.ok;
    } catch (error) {
        console.error("Could not revalidate WebSocket workspace access:", error);
        return false;
    }
}
