import { randomBytes } from "node:crypto";
import { Router } from "express";

const router = Router();
const TICKET_TTL_MS = 60_000;
const tickets = new Map<string, { memberId: string; workspaceId: string; authToken: string; expiresAt: number }>();

router.post("/ws-ticket", (req, res) => {
    const memberId = req.memberId;
    const workspaceId = req.workspaceId;
    if (!memberId || !workspaceId) {
        res.status(401).json({ error: "Authentication required" });
        return;
    }

    const now = Date.now();
    for (const [ticket, value] of tickets) {
        if (value.expiresAt <= now) tickets.delete(ticket);
    }
    if (tickets.size >= 5000) {
        res.status(503).json({ error: "Could not issue a WebSocket ticket" });
        return;
    }

    const ticket = randomBytes(32).toString("base64url");
    tickets.set(ticket, { memberId, workspaceId, authToken: req.authToken ?? "", expiresAt: now + TICKET_TTL_MS });
    res.status(201).json({ ticket, expires_in: TICKET_TTL_MS / 1000 });
});

export function consumeWebSocketTicket(ticket: string | null): { memberId: string; workspaceId: string; authToken: string } | null {
    if (!ticket) return null;
    const value = tickets.get(ticket);
    tickets.delete(ticket);
    return value && value.expiresAt > Date.now()
        ? { memberId: value.memberId, workspaceId: value.workspaceId, authToken: value.authToken }
        : null;
}

export default router;