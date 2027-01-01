# Local development quickstart

These commands start the project/task stack on Linux/macOS with the existing Docker Compose dependencies. Keep each long-running service in a separate terminal. Do not commit local `.env` files.

## Accounts and workspaces

1. Start PostgreSQL and RabbitMQ from the repository root:

   `docker compose -f infrastructure/docker-compose.yml up -d`

2. Create the Identity database once (Identity applies its additive schema at startup):

   `docker exec forge-postgres psql -U forge -d postgres -c "CREATE DATABASE forge_identity;"`

3. Run Tracker migrations (including the non-destructive legacy project workspace backfill):

   `cd services/tracker && . .venv/bin/activate && python manage.py migrate`

   If the project venv has not been created, use the Python extension to configure it, then install `requirements.txt` into that environment.

4. In separate terminals from the repository root, start Identity, Tracker, and Gateway:

   - `go run ./services/identity`
   - `cd services/tracker && .venv/bin/python grpc_server.py`
   - `cd services/gateway && go run .`

5. Copy `frontend/.env.example` to `frontend/.env.local` only if the file does not exist. The browser does not need a bearer token; login sets an HttpOnly, SameSite session cookie.

6. Start the UI:

   `cd frontend && npm run dev`

Visit the Vite URL shown in the terminal. Sign up, sign in, create a workspace, then open it to create projects and manage tasks. Existing projects are preserved and assigned to the Legacy Forge workspace; existing Identity members are migrated into that workspace. New accounts do not join it automatically.

Identity login sessions are opaque random tokens stored only as SHA-256 hashes in the Identity database and delivered through an HttpOnly cookie. Passwords are bcrypt-hashed. For HTTPS deployments, set `FORGE_COOKIE_SECURE=true`; local HTTP development keeps Secure off. Login attempts are limited per source address. Password reset is intentionally not exposed until a real email delivery provider is configured.

## Chat

Chat REST and WebSocket sessions are authenticated through the Gateway Identity service and require membership in the selected workspace. The WebSocket obtains a short-lived, single-use ticket bound to both member and workspace; workspace revocations close active sockets through RabbitMQ and socket actions revalidate access. DMs are unique per workspace/member pair. Group creators/admins manage members, admin roles, group names, and whether all members or only admins may send. Messages can be edited by their sender and deleted as tombstones; no public attachment URLs are provided.

- Configure an ignored `services/chat/.env` from `services/chat/.env.example` with local `DATABASE_URL`, `RABBITMQ_URL`, and `FORGE_GATEWAY_URL` values. Preserve any existing local file and credentials.
- Chat applies SQL migrations in `services/chat/src/database/migrations/` at startup. Existing channels are preserved and backfilled into the Legacy Forge workspace.
- The Gateway/Identity stack publishes newly registered/updated member cache events to RabbitMQ. Start Identity before Chat if you want those events consumed as accounts are created.
- The Vite proxy maps REST `/chat-api`, ticket requests `/chat-auth`, and WebSocket `/chat-ws` to port 8082.
- In separate terminals run `cd services/chat && npm run dev` and `cd frontend && npm run dev`. Confirm the Chat page shows a conversation and the WebSocket state changes to Live after selecting one. REST message sends persist first and are then broadcast to connected channel members.

Run the Chat integration suite against a dedicated PostgreSQL database (never the development database): set `DATABASE_URL` to that database, then run `cd services/chat && npm test`. It exercises workspace membership, member discovery, duplicate DMs, REST/WebSocket delivery, admin-only groups, edits/deletion, and unauthorized access.

## MCP and AI review

- From `services/mcp`, run `mvn test` to compile the tools.
- Copy `services/mcp/.env.example` to ignored `services/mcp/.env` if needed. Configure a random MCP transport token of at least 32 characters, a valid Gateway session token, and `FORGE_MCP_WORKSPACE_ID` for task tools. This shared service identity is limited to that workspace, but is not per-caller identity. AI review requires an AI provider key; webhook reviews require a GitHub token, webhook signing secret, and comma-separated `GITHUB_ALLOWED_REPOSITORIES`. Never paste these values into chat or commit them.
- Load that environment into the local shell without echoing it, then run `mvn spring-boot:run` from `services/mcp`. The MCP endpoint is `http://localhost:8081/mcp`; the signed GitHub webhook is `POST /github/webhook`.
- To verify a real webhook, provide a disposable GitHub test repository and PR, configure a repository Webhook for Pull requests (`opened`, `synchronize`, `reopened`) with a public tunnel to port 8081, and store the identical secret locally. Use a GitHub token able to read pull requests and create issue comments. The service posts ordinary PR comments, not inline review annotations.

## Checks

- Frontend: `cd frontend && npm ci && npm run build && npm run lint`
- Go Identity/Gateway/contracts: `go test ./...` from the repository root, then `cd services/gateway && go test ./...`; Identity PostgreSQL integration tests use `FORGE_IDENTITY_TEST_DATABASE_URL` and are skipped if it is unset.
- Tracker: `cd services/tracker && .venv/bin/python manage.py check && .venv/bin/python manage.py test tasks`
- Chat: `cd services/chat && npm run typecheck && npm test` (integration test requires a dedicated PostgreSQL database)
- MCP: `cd services/mcp && mvn test`

## Current limitations

Email/password accounts, workspace invitations/roles, project/task tenant scoping, and workspace-scoped Chat are implemented. The Identity HTTP API currently binds to loopback by default; set `FORGE_IDENTITY_HTTP_ADDR` and `FORGE_IDENTITY_HTTP_URL` together when services are deployed on separate hosts/containers, and protect that internal API at the network boundary. Project-administrator roles, task reviewer approval UI, workspace deletion/ownership transfer, email-backed password reset, chat file/video attachments, and per-project GitHub/Groq review configuration and task-linked review results remain incomplete. MCP uses a single configured account/workspace session and must only be exposed to trusted clients.
