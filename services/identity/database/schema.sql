CREATE TABLE IF NOT EXISTS members (
    id VARCHAR(100) PRIMARY KEY,
    email VARCHAR(255) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    avatar_url TEXT DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    password_hash TEXT,
    bio TEXT NOT NULL DEFAULT ''
);

ALTER TABLE members ADD COLUMN IF NOT EXISTS password_hash TEXT;
ALTER TABLE members ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS member_roles (
    id BIGSERIAL PRIMARY KEY,
    member_id VARCHAR(100) NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    role VARCHAR(50) NOT NULL,
    project_id VARCHAR(100) DEFAULT '',
    UNIQUE (member_id, role, project_id)
);

CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash CHAR(64) PRIMARY KEY,
    member_id VARCHAR(100) NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS auth_sessions_member_expiry
    ON auth_sessions(member_id, expires_at);

CREATE TABLE IF NOT EXISTS workspaces (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(120) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    allow_member_project_creation BOOLEAN NOT NULL DEFAULT FALSE,
    allow_member_task_creation BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workspace_members (
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    member_id VARCHAR(100) NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL CHECK (role IN ('ADMIN', 'MEMBER')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (workspace_id, member_id)
);

CREATE INDEX IF NOT EXISTS workspace_members_by_member
    ON workspace_members(member_id, workspace_id);

CREATE TABLE IF NOT EXISTS workspace_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    invited_member_id VARCHAR(100) NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    invited_by_member_id VARCHAR(100) NOT NULL REFERENCES members(id),
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    responded_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS unique_pending_workspace_invitation
    ON workspace_invitations(workspace_id, invited_member_id)
    WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS account_action_tokens (
    token_hash CHAR(64) PRIMARY KEY,
    member_id VARCHAR(100) NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    action VARCHAR(20) NOT NULL CHECK (action IN ('EMAIL_VERIFY','PASSWORD_RESET')),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Preserve pre-workspace records without assigning their data to a newly
-- registered user's workspace. New users do not become members automatically.
INSERT INTO workspaces (id, name, description)
VALUES ('00000000-0000-4000-8000-000000000001', 'Legacy Forge',
        'Workspace for data created before workspace isolation.')
ON CONFLICT (id) DO NOTHING;

INSERT INTO workspace_members (workspace_id, member_id, role)
SELECT '00000000-0000-4000-8000-000000000001', id, 'MEMBER'
FROM members
ON CONFLICT (workspace_id, member_id) DO NOTHING;

INSERT INTO workspace_members (workspace_id, member_id, role)
SELECT '00000000-0000-4000-8000-000000000001', id, 'ADMIN'
FROM members
WHERE id = 'member-001'
ON CONFLICT (workspace_id, member_id) DO NOTHING;

