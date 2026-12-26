
import { Router } from "express";
import { pool } from "../database/pool.js";

const router = Router();

// Send a message
router.post("/:channelId/messages", async (req, res) => {
    const { channelId } = req.params;
    const { sender_id, content } = req.body;

    if (
        typeof sender_id !== "string" ||
        typeof content !== "string" ||
        content.trim().length === 0
    ) {
        return res.status(400).json({ error: "Invalid message data" });
    }

    try {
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
            [channelId, sender_id, content.trim()]
        );

        if (result.rows.length === 0) {
            return res.status(403).json({
                error: "Sender is not a member of this channel",
            });
        }

        return res.status(201).json(result.rows[0]);
    } catch (error) {
        console.error("Could not send message:", error);
        return res.status(500).json({ error: "Could not send message" });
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
        (before !== undefined && typeof before !== "string")
    ) {
        return res.status(400).json({ error: "Invalid query parameters" });
    }

    try {
        const membership = await pool.query(
            `SELECT 1
             FROM channel_members
             WHERE channel_id = $1::uuid
               AND member_id = $2::varchar`,
            [channelId, member_id]
        );

        if (membership.rows.length === 0) {
            return res.status(403).json({
                error: "Member does not belong to this channel",
            });
        }

        const result = await pool.query(
            `SELECT id, channel_id, sender_id, content, created_at
             FROM messages
             WHERE channel_id = $1::uuid
               AND ($2::timestamptz IS NULL OR created_at < $2::timestamptz)
             ORDER BY created_at DESC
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
    const { member_id } = req.body;

    if (typeof member_id !== "string") {
        return res.status(400).json({ error: "Invalid member ID" });
    }

    try {
        const result = await pool.query(
            `UPDATE channel_members
             SET last_read_at = NOW()
             WHERE channel_id = $1::uuid
               AND member_id = $2::varchar
             RETURNING channel_id, member_id, last_read_at`,
            [channelId, member_id]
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

    if (typeof member_id !== "string") {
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
             WHERE cm.channel_id = $1::uuid
               AND cm.member_id = $2::varchar
             GROUP BY cm.member_id`,
            [channelId, member_id]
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
