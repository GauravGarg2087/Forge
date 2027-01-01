# Authentication and workspace boundaries

Forge Identity owns member profiles, password hashes, sessions, workspaces, memberships, invitations, and workspace permissions. Signup generates an immutable `FRG-` member ID and bcrypt hash. Login creates an opaque 30-day session, stores only its SHA-256 hash, and sets an HttpOnly, SameSite cookie. Logout revokes the stored session. There is no password-reset endpoint because no email delivery provider is configured.

The Gateway accepts the session cookie or an internal bearer session and validates it through Identity gRPC. Project/task requests require `X-Workspace-ID`; Identity verifies the caller's membership and returns the workspace role and project/task creation settings. Tracker stores each project's workspace UUID and filters project/task queries by that scope. Existing projects are preserved in a special Legacy Forge workspace; existing Identity members are migrated into that workspace and new accounts are not automatically enrolled.

Workspace admins can invite members by Forge ID, accept/decline/revoke invitations, change member/admin roles, configure project/task creation policies, remove members, and leave after promoting another admin if they are the last admin. Membership revocation is published through RabbitMQ so Chat closes affected sockets. Chat REST checks current membership and channels are workspace-scoped; websocket actions revalidate membership and use short-lived one-use member/workspace tickets.

## Security boundaries and remaining work

- Configure `FORGE_COOKIE_SECURE=true` behind HTTPS. The default Identity HTTP listener is loopback-only (`127.0.0.1:50053`); for split hosts set `FORGE_IDENTITY_HTTP_ADDR` and `FORGE_IDENTITY_HTTP_URL` consistently and restrict the internal API at the network layer.
- `FORGE_DEV_SEED=true` is an explicit opt-in for the sample development account. No default sample token/password is accepted. Existing legacy members without a password hash cannot password-login until an account-claim/password provisioning flow is added.
- Workspace roles are `ADMIN` and `MEMBER`. Project-admin membership/permissions, workspace ownership transfer/deletion, and granular reviewer roles are not yet implemented.
- MCP remains a shared service identity scoped by `FORGE_MCP_WORKSPACE_ID`, not caller-specific authorization. GitHub/Groq project configuration and task-linked review results are not yet connected.
- Password reset/email verification requires a real email provider and is intentionally not simulated.
