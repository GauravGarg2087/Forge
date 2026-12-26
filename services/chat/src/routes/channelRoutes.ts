
import { Router } from "express";
import { pool } from "../database/pool.js";
import { removeMemberFromChannel } from "../websocket/websocketServer.js";

const router = Router();

// Get all channels for a member
router.get("/", async (req, res) => {
    const { member_id } = req.query;

    if (typeof member_id !== "string") {
        return res.status(400).json({ error: "Invalid member ID" });
    }

    try {
        const result = await pool.query(
            `SELECT
                c.id,
                c.name,
                c.type,
                c.created_by,
                c.created_at,
                cm.last_read_at,

                COALESCE(
                    (
                        SELECT json_agg(
                            json_build_object(
                                'member_id', cm2.member_id,
                                'name', mc.name,
                                'avatar_url', mc.avatar_url
                            )
                        )
                        FROM channel_members cm2
                        LEFT JOIN member_cache mc
                            ON mc.member_id = cm2.member_id
                        WHERE cm2.channel_id = c.id
                    ),
                    '[]'::json
                ) AS members,

                (
                    SELECT json_build_object(
                        'id', m.id,
                        'sender_id', m.sender_id,
                        'content', m.content,
                        'created_at', m.created_at
                    )
                    FROM messages m
                    WHERE m.channel_id = c.id
                    ORDER BY m.created_at DESC, m.id DESC
                    LIMIT 1
                ) AS last_message,

                (
                    SELECT COUNT(*)::integer
                    FROM messages m
                    WHERE m.channel_id = c.id
                      AND m.sender_id <> cm.member_id
                      AND (
                          cm.last_read_at IS NULL
                          OR m.created_at > cm.last_read_at
                      )
                ) AS unread_count

             FROM channels c
             JOIN channel_members cm
                ON cm.channel_id = c.id

             WHERE cm.member_id = $1

             ORDER BY c.created_at DESC`,
            [member_id]
        );

        return res.status(200).json({
            channels: result.rows,
            count: result.rows.length,
        });
    } catch (error) {
        console.error("Could not retrieve channels:", error);
        return res.status(500).json({
            error: "Could not retrieve channels",
        });
    }
});

// Create a channel
router.post("/", async (req, res) => {
    const { type, name, created_by, member_ids } = req.body;

    if (
        !["DIRECT", "GROUP"].includes(type) ||
        typeof created_by !== "string" ||
        !Array.isArray(member_ids) ||
        !member_ids.every((id: unknown) => typeof id === "string")
    ) {
        return res.status(400).json({ error: "Invalid channel data" });
    }

    const members = [...new Set([created_by, ...member_ids])];

    if (
        (type === "DIRECT" && members.length !== 2) ||
        (type === "GROUP" && members.length < 2)
    ) {
        return res.status(400).json({ error: "Invalid number of channel members" });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        if (type === "DIRECT") {
            const directKey = [...members].sort().join(":");

            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                [directKey]
            );

            const existing = await client.query(
                `SELECT c.id, c.name, c.type, c.created_by, c.created_at
                 FROM channels c
                 JOIN channel_members cm ON cm.channel_id = c.id
                 WHERE c.type = 'DIRECT'
                 GROUP BY c.id
                 HAVING COUNT(*) = 2
                    AND COUNT(*) FILTER (
                        WHERE cm.member_id = ANY($1::varchar[])
                    ) = 2
                 LIMIT 1`,
                [members]
            );

            if (existing.rows.length > 0) {
                await client.query("COMMIT");
                return res.status(200).json(existing.rows[0]);
            }
        }

        const cachedMembers = await client.query(
            `SELECT member_id
             FROM member_cache
             WHERE member_id = ANY($1::varchar[])
               AND is_active = TRUE`,
            [members]
        );

        if (cachedMembers.rows.length !== members.length) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                error: "One or more members do not exist or are inactive",
            });
        }

        const channelResult = await client.query(
            `INSERT INTO channels (name, type, created_by)
             VALUES ($1, $2, $3)
             RETURNING id, name, type, created_by, created_at`,
            [type === "GROUP" ? name ?? null : null, type, created_by]
        );

        const channel = channelResult.rows[0];

        for (const memberId of members) {
            await client.query(
                `INSERT INTO channel_members (channel_id, member_id)
                 VALUES ($1, $2)`,
                [channel.id, memberId]
            );
        }

        await client.query("COMMIT");

        return res.status(201).json({
            ...channel,
            members,
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Could not create channel:", error);
        return res.status(500).json({ error: "Could not create channel" });
    } finally {
        client.release();
    }
});

// Add a member to a group channel
router.post("/:channelId/members", async (req, res) => {
    const { channelId } = req.params;
    const { requester_id, member_id } = req.body;

    if (
        typeof requester_id !== "string" ||
        typeof member_id !== "string"
    ) {
        return res.status(400).json({ error: "Invalid member data" });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const channel = await client.query(
            `SELECT type, created_by
             FROM channels
             WHERE id = $1::uuid
             FOR UPDATE`,
            [channelId]
        );

        if (channel.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Channel not found" });
        }

        if (channel.rows[0].type !== "GROUP") {
            await client.query("ROLLBACK");
            return res.status(400).json({
                error: "Members can only be added to group channels",
            });
        }

        if (channel.rows[0].created_by !== requester_id) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "Only the group creator can add members",
            });
        }

        const member = await client.query(
            `SELECT member_id
             FROM member_cache
             WHERE member_id = $1
               AND is_active = TRUE`,
            [member_id]
        );

        if (member.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                error: "Member does not exist or is inactive",
            });
        }

        const result = await client.query(
            `INSERT INTO channel_members (channel_id, member_id)
             VALUES ($1::uuid, $2)
             ON CONFLICT (channel_id, member_id) DO NOTHING
             RETURNING channel_id, member_id, joined_at`,
            [channelId, member_id]
        );

        await client.query("COMMIT");

        return res.status(200).json({
            message: result.rows.length > 0
                ? "Member added successfully"
                : "Member is already in this channel",
            member: result.rows[0] ?? {
                channel_id: channelId,
                member_id,
            },
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Could not add channel member:", error);
        return res.status(500).json({
            error: "Could not add channel member",
        });
    } finally {
        client.release();
    }
});

// Remove a member from a group channel
router.delete("/:channelId/members/:memberId", async (req, res) => {
    const { channelId, memberId } = req.params;
    const { requester_id } = req.body;

    if (typeof requester_id !== "string") {
        return res.status(400).json({ error: "Invalid requester ID" });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const channel = await client.query(
            `SELECT type, created_by
             FROM channels
             WHERE id = $1::uuid
             FOR UPDATE`,
            [channelId]
        );

        if (channel.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ error: "Channel not found" });
        }

        if (channel.rows[0].type !== "GROUP") {
            await client.query("ROLLBACK");
            return res.status(400).json({
                error: "Members can only be removed from group channels",
            });
        }

        const isCreator = channel.rows[0].created_by === requester_id;
        const isRemovingSelf = requester_id === memberId;

        if (!isCreator && !isRemovingSelf) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                error: "You cannot remove this member",
            });
        }

        const membership = await client.query(
            `SELECT 1
             FROM channel_members
             WHERE channel_id = $1::uuid
               AND member_id = $2`,
            [channelId, memberId]
        );

        if (membership.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                error: "Member is not in this channel",
            });
        }

        const count = await client.query(
            `SELECT COUNT(*)::integer AS total
             FROM channel_members
             WHERE channel_id = $1::uuid`,
            [channelId]
        );

        if (count.rows[0].total <= 2) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                error: "A group must have at least two members",
            });
        }

        await client.query(
            `DELETE FROM channel_members
             WHERE channel_id = $1::uuid
               AND member_id = $2`,
            [channelId, memberId]
        );

        await client.query("COMMIT");

        // Remove the member's active WebSocket subscriptions.
        removeMemberFromChannel(channelId, memberId);

        return res.status(200).json({
            message: "Member removed successfully",
            channel_id: channelId,
            member_id: memberId,
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Could not remove channel member:", error);
        return res.status(500).json({
            error: "Could not remove channel member",
        });
    } finally {
        client.release();
    }
});

export default router;
