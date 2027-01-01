import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { WebSocket, WebSocketServer } from "ws";

import { app } from "../src/app.js";
import { pool } from "../src/database/pool.js";
import { runMigrations } from "../src/database/migrate.js";
import { setupWebSocketServer } from "../src/websocket/websocketServer.js";

const memberOne = `chat-one-${randomUUID()}`;
const memberTwo = `chat-two-${randomUUID()}`;
const workspaceId = "00000000-0000-4000-8000-000000000001";
const originalGatewayUrl = process.env.FORGE_GATEWAY_URL;
let identityServer: Server;
let chatServer: Server;
let webSocketServer: WebSocketServer;
let baseUrl: string;
let wsBaseUrl: string;
let channelId = "";

before(async () => {
    await runMigrations();
    await runMigrations();

    identityServer = createServer((request, response) => {
        const token = request.headers.authorization;
        const identity = token === "Bearer token-one"
            ? memberOne
            : token === "Bearer token-two" ? memberTwo : "";
        if (!identity) {
            response.writeHead(401).end();
            return;
        }
        if (request.url === "/identity") {
            response.writeHead(200, { "Content-Type": "application/json" });
            response.end(JSON.stringify({ member_id: identity }));
            return;
        }
        if (request.url === `/workspace-access?workspace_id=${workspaceId}`) {
            response.writeHead(200, { "Content-Type": "application/json" });
            response.end(JSON.stringify({ workspace_id: workspaceId, role: "MEMBER" }));
            return;
        }
        if (request.url?.startsWith("/workspace-access?workspace_id=")) {
            response.writeHead(403).end();
            return;
        }
        if (request.url === `/workspaces/${workspaceId}/members`) {
            response.writeHead(200, { "Content-Type": "application/json" });
            response.end(JSON.stringify({ members: [
                { id: memberOne, name: "Chat Test One", email: `${memberOne}@test.invalid`, avatar_url: "" },
                { id: memberTwo, name: "Chat Test Two", email: `${memberTwo}@test.invalid`, avatar_url: "" },
            ] }));
            return;
        }
        response.writeHead(404).end();
    });
    identityServer.listen(0, "127.0.0.1");
    await once(identityServer, "listening");
    process.env.FORGE_GATEWAY_URL = `http://127.0.0.1:${(identityServer.address() as AddressInfo).port}`;

    await pool.query(
        `INSERT INTO member_cache (member_id, email, name, is_active)
         VALUES ($1, $2, $3, TRUE), ($4, $5, $6, TRUE)
         ON CONFLICT (member_id) DO UPDATE SET is_active = TRUE`,
        [memberOne, `${memberOne}@test.invalid`, "Chat Test One",
            memberTwo, `${memberTwo}@test.invalid`, "Chat Test Two"]
    );

    chatServer = createServer(app);
    webSocketServer = setupWebSocketServer(chatServer);
    chatServer.listen(0, "127.0.0.1");
    await once(chatServer, "listening");
    const port = (chatServer.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
    wsBaseUrl = `ws://127.0.0.1:${port}/ws`;
});

after(async () => {
    if (channelId) await pool.query("DELETE FROM channels WHERE id = $1::uuid", [channelId]);
    await pool.query("DELETE FROM channel_members WHERE member_id = ANY($1::varchar[])", [[memberOne, memberTwo]]);
    await pool.query("DELETE FROM member_cache WHERE member_id = ANY($1::varchar[])", [[memberOne, memberTwo]]);
    webSocketServer?.close();
    await closeServer(chatServer);
    await closeServer(identityServer);
    await pool.end();
    if (originalGatewayUrl === undefined) delete process.env.FORGE_GATEWAY_URL;
    else process.env.FORGE_GATEWAY_URL = originalGatewayUrl;
});

test("authenticated REST messages persist and broadcast over WebSocket", async () => {
    const noAuth = await fetch(`${baseUrl}/channels?member_id=${encodeURIComponent(memberOne)}`);
    assert.equal(noAuth.status, 401);

    const impersonation = await request("token-one", `/channels?member_id=${encodeURIComponent(memberTwo)}`);
    assert.equal(impersonation.status, 403);
    const outsideWorkspace = await request("token-one", `/channels?member_id=${encodeURIComponent(memberOne)}`, {
        headers: { "X-Workspace-ID": "00000000-0000-4000-8000-000000000099" },
    });
    assert.equal(outsideWorkspace.status, 403);
    const directory = await request("token-one", "/channels/directory?q=Chat");
    assert.equal(directory.status, 200);
    assert.equal((await directory.json() as { members: unknown[] }).members.length, 1);

    const created = await request("token-one", "/channels", {
        method: "POST",
        body: JSON.stringify({
            type: "GROUP",
            name: "Chat integration",
            created_by: memberOne,
            member_ids: [memberTwo],
            send_policy: "ADMINS_ONLY",
        }),
    });
    assert.equal(created.status, 201);
    const channel = await created.json() as { id: string; members: string[] };
    channelId = channel.id;

    const listed = await request("token-one", `/channels?member_id=${encodeURIComponent(memberOne)}`);
    assert.equal(listed.status, 200);
    assert.equal((await listed.json() as { channels: unknown[] }).channels.length, 1);

    const [ticketOneResponse, ticketTwoResponse] = await Promise.all([
        request("token-one", "/auth/ws-ticket", { method: "POST" }),
        request("token-two", "/auth/ws-ticket", { method: "POST" }),
    ]);
    const ticketOne = await ticketOneResponse.json() as { ticket: string };
    const ticketTwo = await ticketTwoResponse.json() as { ticket: string };
    const socketOne = await connect(`${wsBaseUrl}?ticket=${encodeURIComponent(ticketOne.ticket)}`);
    const socketTwo = await connect(`${wsBaseUrl}?ticket=${encodeURIComponent(ticketTwo.ticket)}`);

    try {
        const joinedOne = waitForEvent(socketOne, "joined");
        const joinedTwo = waitForEvent(socketTwo, "joined");
        socketOne.send(JSON.stringify({ type: "join", channel_id: channelId, member_id: memberOne }));
        socketTwo.send(JSON.stringify({ type: "join", channel_id: channelId, member_id: memberTwo }));
        await Promise.all([joinedOne, joinedTwo]);

        const blockedSocketMessage = waitForEvent(socketTwo, "error");
        socketTwo.send(JSON.stringify({ type: "send_message", channel_id: channelId, content: "members may not send" }));
        await blockedSocketMessage;

        const receivedOne = waitForEvent(socketOne, "new_message");
        const receivedTwo = waitForEvent(socketTwo, "new_message");
        const sent = await request("token-one", `/channels/${channelId}/messages`, {
            method: "POST",
            body: JSON.stringify({ sender_id: memberOne, content: "Persist, then broadcast." }),
        });
        assert.equal(sent.status, 201);
        const savedMessage = await sent.json() as { id: string; content: string };
        assert.equal(savedMessage.content, "Persist, then broadcast.");
        const [liveOne, liveTwo] = await Promise.all([receivedOne, receivedTwo]);
        assert.equal(liveOne.message.id, savedMessage.id);
        assert.equal(liveTwo.message.id, savedMessage.id);

        const edited = await request("token-one", `/channels/${channelId}/messages/${savedMessage.id}`, {
            method: "PATCH",
            body: JSON.stringify({ content: "Edited and persisted." }),
        });
        assert.equal(edited.status, 200);
        assert.equal((await edited.json() as { content: string }).content, "Edited and persisted.");
        const unauthorizedEdit = await request("token-two", `/channels/${channelId}/messages/${savedMessage.id}`, {
            method: "PATCH",
            body: JSON.stringify({ content: "not the sender" }),
        });
        assert.equal(unauthorizedEdit.status, 404);

        const deleted = await request("token-one", `/channels/${channelId}/messages/${savedMessage.id}`, { method: "DELETE" });
        assert.equal(deleted.status, 200);
        const deletedMessage = await deleted.json() as { content: string; deleted_at: string };
        assert.equal(deletedMessage.content, "[Message deleted]");
        assert.ok(deletedMessage.deleted_at);

        const history = await request("token-two", `/channels/${channelId}/messages?member_id=${encodeURIComponent(memberTwo)}`);
        assert.equal(history.status, 200);
        const historyMessages = (await history.json() as { messages: { id: string; deleted_at: string | null }[] }).messages;
        assert.equal(historyMessages[0]?.id, savedMessage.id);
        assert.ok(historyMessages[0]?.deleted_at);

        const mismatch = await request("token-two", `/channels/${channelId}/messages`, {
            method: "POST",
            body: JSON.stringify({ sender_id: memberOne, content: "spoof" }),
        });
        assert.equal(mismatch.status, 403);

        const memberSend = await request("token-two", `/channels/${channelId}/messages`, {
            method: "POST",
            body: JSON.stringify({ sender_id: memberTwo, content: "members may not send here" }),
        });
        assert.equal(memberSend.status, 403);

        const tooLong = await request("token-one", `/channels/${channelId}/messages`, {
            method: "POST",
            body: JSON.stringify({ sender_id: memberOne, content: "x".repeat(10_001) }),
        });
        assert.equal(tooLong.status, 400);

        const directOne = await request("token-one", "/channels", {
            method: "POST",
            body: JSON.stringify({ type: "DIRECT", created_by: memberOne, member_ids: [memberTwo] }),
        });
        const directOneData = await directOne.json() as { id: string };
        const directTwo = await request("token-one", "/channels", {
            method: "POST",
            body: JSON.stringify({ type: "DIRECT", created_by: memberOne, member_ids: [memberTwo] }),
        });
        const directTwoData = await directTwo.json() as { id: string };
        assert.equal(directOneData.id, directTwoData.id);
    } finally {
        const closedOne = once(socketOne, "close");
        const closedTwo = once(socketTwo, "close");
        socketOne.close();
        socketTwo.close();
        await Promise.all([closedOne, closedTwo]);
    }

    process.env.FORGE_GATEWAY_URL = "http://127.0.0.1:1";
    const unavailableIdentity = await request("token-one", "/channels");
    assert.equal(unavailableIdentity.status, 503);
});

async function request(token: string, path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(`${baseUrl}${path}`, {
        ...init,
        headers: {
            Authorization: `Bearer ${token}`,
            "X-Workspace-ID": workspaceId,
            ...(init.body ? { "Content-Type": "application/json" } : {}),
            ...init.headers,
        },
    });
}

async function connect(url: string): Promise<WebSocket> {
    const socket = new WebSocket(url);
    await once(socket, "open");
    socket.on("error", () => undefined);
    return socket;
}

function waitForEvent(socket: WebSocket, type: string): Promise<{ type: string; message: { id: string } }> {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(`Timed out waiting for ${type}`)), 5000);
        const onMessage = (data: Buffer) => {
            const event = JSON.parse(data.toString()) as { type: string; message: { id: string } };
            if (event.type !== type) return;
            clearTimeout(timeout);
            socket.off("message", onMessage);
            resolve(event);
        };
        socket.on("message", onMessage);
    });
}

async function closeServer(server: Server | undefined): Promise<void> {
    if (!server?.listening) return;
    await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
    });
}