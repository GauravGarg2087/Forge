import type { NextFunction, Request, Response } from "express";
import { pool } from "../database/pool.js";

declare global {
    namespace Express {
        interface Request {
            memberId?: string;
            authToken?: string;
            workspaceId?: string;
            workspaceMemberIds?: Set<string>;
        }
    }
}

export async function authenticate(
    req: Request,
    res: Response,
    next: NextFunction
): Promise<void> {
    const authorization = req.header("authorization") ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    let token = match?.[1] ?? "";
    if (!token) {
        const sessionCookie = (req.header("cookie") ?? "")
            .split(";")
            .map((item) => item.trim())
            .find((item) => item.startsWith("forge_session="));
        if (sessionCookie) token = decodeURIComponent(sessionCookie.slice("forge_session=".length));
    }
    if (!token) {
        res.status(401).json({ error: "Bearer token required" });
        return;
    }

    const gatewayUrl = process.env.FORGE_GATEWAY_URL ?? "http://localhost:8080";
    try {
        const response = await fetch(new URL("/identity", gatewayUrl), {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(3000),
        });
        if (response.status === 401) {
            res.status(401).json({ error: "Invalid bearer token" });
            return;
        }
        if (!response.ok) {
            res.status(503).json({ error: "Identity service is unavailable" });
            return;
        }

        const identity: unknown = await response.json();
        const memberId =
            typeof identity === "object" && identity !== null &&
            "member_id" in identity && typeof identity.member_id === "string"
                ? identity.member_id
                : "";
        if (!memberId) {
            res.status(503).json({ error: "Identity service returned an invalid identity" });
            return;
        }

        const suppliedIds = [
            req.query.member_id,
            req.body?.created_by,
            req.body?.requester_id,
            req.body?.sender_id,
        ].filter((value): value is string => typeof value === "string");
        if (suppliedIds.some((value) => value !== memberId)) {
            res.status(403).json({ error: "Requested member does not match the authenticated identity" });
            return;
        }

        req.memberId = memberId;
        req.authToken = token;
        if (req.originalUrl.startsWith("/channels") || req.path.startsWith("/ws-ticket")) {
            const workspaceId = req.header("x-workspace-id")?.trim() ?? "";
            if (!workspaceId) {
                res.status(400).json({ error: "X-Workspace-ID is required" });
                return;
            }
            const accessResponse = await fetch(
                new URL(`/workspace-access?workspace_id=${encodeURIComponent(workspaceId)}`, gatewayUrl),
                { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3000) },
            );
            if (accessResponse.status === 403) {
                res.status(403).json({ error: "Workspace membership required" });
                return;
            }
            if (!accessResponse.ok) {
                res.status(503).json({ error: "Workspace authorization is unavailable" });
                return;
            }
            const membersResponse = await fetch(
                new URL(`/workspaces/${encodeURIComponent(workspaceId)}/members`, gatewayUrl),
                { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3000) },
            );
            if (!membersResponse.ok) {
                res.status(503).json({ error: "Workspace member directory is unavailable" });
                return;
            }
            const membersPayload: unknown = await membersResponse.json();
            const workspaceMembers = typeof membersPayload === "object" && membersPayload !== null && "members" in membersPayload && Array.isArray(membersPayload.members)
                ? membersPayload.members.filter((member: unknown) => typeof member === "object" && member !== null && "id" in member && typeof member.id === "string" && "email" in member && typeof member.email === "string" && "name" in member && typeof member.name === "string") as { id: string; email: string; name: string; avatar_url?: string }[]
                : [];
            const workspaceMemberIds = workspaceMembers.map((member) => member.id);
            for (const member of workspaceMembers) {
                await pool.query(
                    `INSERT INTO member_cache(member_id,email,name,avatar_url,is_active)
                     VALUES($1,$2,$3,$4,TRUE)
                     ON CONFLICT(member_id) DO UPDATE SET email=EXCLUDED.email,name=EXCLUDED.name,
                        avatar_url=EXCLUDED.avatar_url,is_active=TRUE,updated_at=NOW()`,
                    [member.id, member.email, member.name, member.avatar_url ?? ""],
                );
            }
            req.workspaceMemberIds = new Set(workspaceMemberIds);
            req.workspaceId = workspaceId;
        }
        next();
    } catch (error) {
        console.error("Could not validate Chat identity:", error);
        res.status(503).json({ error: "Identity service is unavailable" });
    }
}