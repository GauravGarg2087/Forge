
import { Router } from "express";
import { pool } from "../database/pool.js";
import { broadcastMessage } from "../websocket/websocketServer.js";

const router = Router();

// Send a message
router.post("/:channelId/messages", async (req, res) => {
    const { channelId } = req.params;
    const { sender_id, content } = req.body;

    if (
        typeof sender_id !== "string" ||
        typeof content !== "string" ||
        content.trim().length === 0 ||
        content.length > 10_000 ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelId)
    ) {
        return res.status(400).json({ error: "Invalid message data" });
    }

    try {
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
                        [channelId, sender_id, content.trim(), req.workspaceId]
        );

        if (result.rows.length === 0) {
            return res.status(403).json({
                error: "Sender is not a member of this channel",
            });
        }

        broadcastMessage(channelId, result.rows[0]);
        return res.status(201).json(result.rows[0]);
    } catch (error) {
        console.error("Could not send message:", error);
        return res.status(500).json({ error: "Could not send message" });
    }
});

router.patch("/:channelId/messages/:messageId", async (req, res) => {
    const { channelId, messageId } = req.params;
    const memberId = req.memberId;
    const { content } = req.body as { content?: unknown };
    if (!memberId || typeof content !== "string" || !content.trim() || content.length > 10_000
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelId)
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(messageId)) {
        return res.status(400).json({ error: "Invalid message update" });
    }
    try {
        const result = await pool.query(
            `UPDATE messages m SET content = $1, updated_at = NOW()
             FROM channels c JOIN channel_members cm ON cm.channel_id = c.id
             WHERE m.id = $2::uuid AND m.channel_id = $3::uuid AND c.id = m.channel_id
               AND c.workspace_id = $4 AND cm.member_id = $5 AND m.sender_id = $5
               AND m.deleted_at IS NULL
               AND (c.type <> 'GROUP' OR COALESCE(c.send_policy, 'EVERYONE') = 'EVERYONE'
                    OR EXISTS (SELECT 1 FROM channel_group_admins ga
                               WHERE ga.channel_id = c.id AND ga.member_id = $5))
             RETURNING m.id, m.channel_id, m.sender_id, m.content, m.created_at, m.updated_at, m.deleted_at`,
            [content.trim(), messageId, channelId, req.workspaceId, memberId]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: "Message not found or cannot be edited" });
        broadcastMessage(channelId, result.rows[0], "message_updated");
        return res.status(200).json(result.rows[0]);
    } catch (error) {
        console.error("Could not edit message:", error);
        return res.status(500).json({ error: "Could not edit message" });
    }
});

router.delete("/:channelId/messages/:messageId", async (req, res) => {
    const { channelId, messageId } = req.params;
    const memberId = req.memberId;
    if (!memberId
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelId)
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(messageId)) {
        return res.status(400).json({ error: "Invalid message delete request" });
    }
    try {
        const result = await pool.query(
            `UPDATE messages m SET content = '[Message deleted]', deleted_at = NOW(), updated_at = NOW()
             FROM channels c JOIN channel_members cm ON cm.channel_id = c.id
             WHERE m.id = $1::uuid AND m.channel_id = $2::uuid AND c.id = m.channel_id
               AND c.workspace_id = $3 AND cm.member_id = $4 AND m.deleted_at IS NULL
               AND (m.sender_id = $4 OR EXISTS (SELECT 1 FROM channel_group_admins ga
                                                WHERE ga.channel_id = c.id AND ga.member_id = $4))
             RETURNING m.id, m.channel_id, m.sender_id, m.content, m.created_at, m.updated_at, m.deleted_at`,
            [messageId, channelId, req.workspaceId, memberId]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: "Message not found or cannot be deleted" });
        broadcastMessage(channelId, result.rows[0], "message_deleted");
        return res.status(200).json(result.rows[0]);
    } catch (error) {
        console.error("Could not delete message:", error);
        return res.status(500).json({ error: "Could not delete message" });
    }
});

// Get message history
router.get("/:channelId/messages", async (req, res) => {
    const { channelId } = req.params;
    const { member_id, limit = "50", before } = req.query;

    if (
        typeof member_id !== "string" ||
        !/^\d+$/.test(String(limit)) ||
        Number(limit) < 1 ||
        Number(limit) > 100 ||
        (before !== undefined && typeof before !== "string") ||
        (typeof before === "string" && Number.isNaN(Date.parse(before))) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelId)
    ) {
        return res.status(400).json({ error: "Invalid query parameters" });
    }

    try {
        const membership = await pool.query(
                        `SELECT 1 FROM channel_members cm
                         JOIN channels c ON c.id = cm.channel_id
                         WHERE cm.channel_id = $1::uuid AND cm.member_id = $2::varchar
                             AND c.workspace_id = $3`,
                        [channelId, member_id, req.workspaceId]
        );

        if (membership.rows.length === 0) {
            return res.status(403).json({
                error: "Member does not belong to this channel",
            });
        }

        const result = await pool.query(
            `SELECT id, channel_id, sender_id, content, created_at, updated_at, deleted_at
             FROM messages
             WHERE channel_id = $1::uuid
               AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
             ORDER BY created_at DESC, id DESC
             LIMIT $3::integer`,
            [channelId, before ?? null, Number(limit)]
        );

        return res.status(200).json({
            messages: result.rows.reverse(),
            count: result.rows.length,
        });
    } catch (error) {
        console.error("Could not retrieve messages:", error);
        return res.status(500).json({
            error: "Could not retrieve messages",
        });
    }
});
// Mark a channel as read
router.patch("/:channelId/read", async (req, res) => {
    const { channelId } = req.params;
    const member_id = req.memberId;

    if (typeof member_id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelId)) {
        return res.status(400).json({ error: "Invalid member ID" });
    }

    try {
        const result = await pool.query(
            `UPDATE channel_members
             SET last_read_at = NOW()
                         WHERE channel_id = $1::uuid
                             AND member_id = $2::varchar
                             AND EXISTS (SELECT 1 FROM channels c WHERE c.id = $1::uuid AND c.workspace_id = $3)
             RETURNING channel_id, member_id, last_read_at`,
                        [channelId, member_id, req.workspaceId]
        );

        if (result.rows.length === 0) {
            return res.status(403).json({
                error: "Member does not belong to this channel",
            });
        }

        return res.status(200).json(result.rows[0]);
    } catch (error) {
        console.error("Could not mark channel as read:", error);
        return res.status(500).json({
            error: "Could not mark channel as read",
        });
    }
});
// Get unread message count
router.get("/:channelId/unread", async (req, res) => {
    const { channelId } = req.params;
    const { member_id } = req.query;

    if (typeof member_id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelId)) {
        return res.status(400).json({ error: "Invalid member ID" });
    }

    try {
        const result = await pool.query(
            `SELECT COUNT(m.id)::integer AS unread_count
             FROM channel_members cm
             LEFT JOIN messages m
                ON m.channel_id = cm.channel_id
               AND m.sender_id <> cm.member_id
               AND m.created_at > COALESCE(
                   cm.last_read_at,
                   '1970-01-01'::timestamptz
               )
                         JOIN channels c ON c.id = cm.channel_id
                         WHERE cm.channel_id = $1::uuid
                             AND cm.member_id = $2::varchar
                             AND c.workspace_id = $3
             GROUP BY cm.member_id`,
                        [channelId, member_id, req.workspaceId]
        );

        if (result.rows.length === 0) {
            return res.status(403).json({
                error: "Member does not belong to this channel",
            });
        }

        return res.status(200).json({
            channel_id: channelId,
            member_id,
            unread_count: result.rows[0].unread_count,
        });
    } catch (error) {
        console.error("Could not retrieve unread count:", error);
        return res.status(500).json({
            error: "Could not retrieve unread count",
        });
    }
});
export default router;
