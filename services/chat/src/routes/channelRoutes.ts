
import { Router } from "express";
import { pool } from "../database/pool.js";
import { removeMemberFromChannel } from "../websocket/websocketServer.js";

const router = Router();

router.get("/directory", async (req, res) => {
    const members = [...(req.workspaceMemberIds ?? new Set<string>())]
        .filter((memberId) => memberId !== req.memberId);
    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    if (members.length === 0) return res.status(200).json({ members: [] });
    try {
        const result = await pool.query(
            `SELECT member_id, name, avatar_url
             FROM member_cache
             WHERE is_active = TRUE AND member_id = ANY($1::varchar[])
               AND ($2 = '' OR name ILIKE '%' || $2 || '%' OR member_id ILIKE '%' || $2 || '%')
             ORDER BY name
             LIMIT 100`,
            [members, search]
        );
        return res.status(200).json({ members: result.rows });
    } catch (error) {
        console.error("Could not load workspace member directory:", error);
        return res.status(500).json({ error: "Could not load workspace member directory" });
    }
});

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
                c.workspace_id,
                c.send_policy,
                COALESCE((
                    SELECT json_agg(ga.member_id ORDER BY ga.member_id)
                    FROM channel_group_admins ga
                    WHERE ga.channel_id = c.id
                ), '[]'::json) AS admins,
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
                             AND c.workspace_id = $2

             ORDER BY c.created_at DESC`,
                        [member_id, req.workspaceId]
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
    const { type, name, created_by, member_ids, send_policy } = req.body;

    if (
        !["DIRECT", "GROUP"].includes(type) ||
        typeof created_by !== "string" ||
        created_by.length < 1 || created_by.length > 100 ||
        !Array.isArray(member_ids) ||
        member_ids.length > 49 ||
        !member_ids.every((id: unknown) => typeof id === "string" && id.length > 0 && id.length <= 100) ||
        (type === "GROUP" && (typeof name !== "string" || !name.trim() || name.trim().length > 255)) ||
        (send_policy !== undefined && !["EVERYONE", "ADMINS_ONLY"].includes(send_policy))
    ) {
        return res.status(400).json({ error: "Invalid channel data" });
    }

    const members = [...new Set([created_by, ...member_ids])];
    const workspaceId = req.workspaceId;
    const authorizedMembers = req.workspaceMemberIds ?? new Set<string>();
    if (!workspaceId || members.some((memberId: string) => !authorizedMembers.has(memberId))) {
        return res.status(403).json({ error: "Every conversation participant must belong to this workspace" });
    }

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
            const directKey = `${workspaceId}:${[...members].sort().join(":")}`;

            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext($1))",
                [directKey]
            );

            const existing = await client.query(
                `SELECT c.id, c.name, c.type, c.created_by, c.created_at
                 FROM channels c
                 JOIN channel_members cm ON cm.channel_id = c.id
                                 WHERE c.type = 'DIRECT'
                                     AND c.workspace_id = $2
                 GROUP BY c.id
                 HAVING COUNT(*) = 2
                    AND COUNT(*) FILTER (
                        WHERE cm.member_id = ANY($1::varchar[])
                    ) = 2
                 LIMIT 1`,
                [members, workspaceId]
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
            `INSERT INTO channels (name, type, created_by, workspace_id, send_policy)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, name, type, created_by, created_at, workspace_id, send_policy`,
            [type === "GROUP" ? name ?? null : null, type, created_by, workspaceId,
                type === "GROUP" && send_policy === "ADMINS_ONLY" ? "ADMINS_ONLY" : "EVERYONE"]
        );

        const channel = channelResult.rows[0];

        for (const memberId of members) {
            await client.query(
                `INSERT INTO channel_members (channel_id, member_id)
                 VALUES ($1, $2)`,
                [channel.id, memberId]
            );
        }

        if (type === "DIRECT") {
            const [memberOne, memberTwo] = [...members].sort();
            await client.query(
                `INSERT INTO direct_conversations(channel_id, workspace_id, member_one_id, member_two_id)
                 VALUES ($1::uuid, $2, $3, $4)`,
                [channel.id, workspaceId, memberOne, memberTwo]
            );
        } else {
            await client.query(
                `INSERT INTO channel_group_admins(channel_id, member_id) VALUES ($1::uuid, $2)`,
                [channel.id, created_by]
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
        typeof member_id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelId)
    ) {
        return res.status(400).json({ error: "Invalid member data" });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const channel = await client.query(
            `SELECT type, created_by
             FROM channels
             WHERE id = $1::uuid AND workspace_id = $2
             FOR UPDATE`,
            [channelId, req.workspaceId]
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

        const requesterAdmin = await client.query(
            `SELECT 1 FROM channel_group_admins WHERE channel_id = $1::uuid AND member_id = $2`,
            [channelId, requester_id]
        );
        if (requesterAdmin.rows.length === 0) {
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
        if (!req.workspaceMemberIds?.has(member_id)) {
            await client.query("ROLLBACK");
            return res.status(403).json({ error: "Member is not part of this workspace" });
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

    if (typeof requester_id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelId)) {
        return res.status(400).json({ error: "Invalid requester ID" });
    }

    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const channel = await client.query(
            `SELECT type, created_by
             FROM channels
             WHERE id = $1::uuid AND workspace_id = $2
             FOR UPDATE`,
            [channelId, req.workspaceId]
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

        const requesterAdmin = await client.query(
            `SELECT 1 FROM channel_group_admins WHERE channel_id = $1::uuid AND member_id = $2`,
            [channelId, requester_id]
        );
        const isAdmin = requesterAdmin.rows.length > 0;
        const isRemovingSelf = requester_id === memberId;

        if (!isAdmin && !isRemovingSelf) {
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

        const removingAdmin = await client.query(
            `SELECT 1 FROM channel_group_admins WHERE channel_id = $1::uuid AND member_id = $2`,
            [channelId, memberId]
        );
        if (removingAdmin.rows.length > 0) {
            const admins = await client.query(
                `SELECT COUNT(*)::integer AS total FROM channel_group_admins WHERE channel_id = $1::uuid`,
                [channelId]
            );
            if (admins.rows[0].total <= 1) {
                await client.query("ROLLBACK");
                return res.status(409).json({ error: "Promote another group administrator before leaving or removing the last administrator" });
            }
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

router.patch("/:channelId/settings", async (req, res) => {
    const { channelId } = req.params;
    const memberId = req.memberId;
    const { name, send_policy } = req.body as { name?: unknown; send_policy?: unknown };
    if (!memberId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelId)
        || (name !== undefined && (typeof name !== "string" || !name.trim() || name.trim().length > 255))
        || (send_policy !== undefined && !["EVERYONE", "ADMINS_ONLY"].includes(String(send_policy)))) {
        return res.status(400).json({ error: "Invalid group settings" });
    }
    try {
        const admin = await pool.query(
            `SELECT c.id FROM channels c JOIN channel_group_admins ga ON ga.channel_id = c.id
             WHERE c.id = $1::uuid AND c.workspace_id = $2 AND c.type = 'GROUP' AND ga.member_id = $3`,
            [channelId, req.workspaceId, memberId]
        );
        if (admin.rows.length === 0) return res.status(403).json({ error: "Group administrator permission required" });
        const result = await pool.query(
            `UPDATE channels SET name = COALESCE($1, name), send_policy = COALESCE($2, send_policy)
             WHERE id = $3::uuid AND workspace_id = $4
             RETURNING id, name, send_policy`,
            [typeof name === "string" ? name.trim() : null, typeof send_policy === "string" ? send_policy : null, channelId, req.workspaceId]
        );
        return res.status(200).json(result.rows[0]);
    } catch (error) {
        console.error("Could not update group settings:", error);
        return res.status(500).json({ error: "Could not update group settings" });
    }
});

router.put("/:channelId/admins/:memberId", async (req, res) => {
    const { channelId, memberId: targetMemberId } = req.params;
    const requesterId = req.memberId;
    const { is_admin } = req.body as { is_admin?: unknown };
    if (!requesterId || typeof is_admin !== "boolean"
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(channelId)) {
        return res.status(400).json({ error: "Invalid group administrator request" });
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const group = await client.query(
            `SELECT c.id FROM channels c JOIN channel_group_admins ga ON ga.channel_id = c.id
             WHERE c.id = $1::uuid AND c.workspace_id = $2 AND c.type = 'GROUP' AND ga.member_id = $3 FOR UPDATE OF c`,
            [channelId, req.workspaceId, requesterId]
        );
        if (group.rows.length === 0) { await client.query("ROLLBACK"); return res.status(403).json({ error: "Group administrator permission required" }); }
        const member = await client.query(`SELECT 1 FROM channel_members WHERE channel_id = $1::uuid AND member_id = $2`, [channelId, targetMemberId]);
        if (member.rows.length === 0) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Group member not found" }); }
        if (is_admin) {
            await client.query(`INSERT INTO channel_group_admins(channel_id, member_id) VALUES ($1::uuid, $2) ON CONFLICT DO NOTHING`, [channelId, targetMemberId]);
        } else {
            const current = await client.query(`SELECT 1 FROM channel_group_admins WHERE channel_id = $1::uuid AND member_id = $2`, [channelId, targetMemberId]);
            if (current.rows.length > 0) {
                const count = await client.query(`SELECT COUNT(*)::integer AS total FROM channel_group_admins WHERE channel_id = $1::uuid`, [channelId]);
                if (count.rows[0].total <= 1) { await client.query("ROLLBACK"); return res.status(409).json({ error: "A group must retain at least one administrator" }); }
                await client.query(`DELETE FROM channel_group_admins WHERE channel_id = $1::uuid AND member_id = $2`, [channelId, targetMemberId]);
            }
        }
        await client.query("COMMIT");
        return res.status(200).json({ member_id: targetMemberId, is_admin });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Could not update group administrator:", error);
        return res.status(500).json({ error: "Could not update group administrator" });
    } finally { client.release(); }
});

export default router;
