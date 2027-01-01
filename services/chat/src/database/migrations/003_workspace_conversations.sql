ALTER TABLE channels
    ADD COLUMN IF NOT EXISTS workspace_id VARCHAR(36)
    NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';

ALTER TABLE channels
    ADD COLUMN IF NOT EXISTS send_policy VARCHAR(20)
    NOT NULL DEFAULT 'EVERYONE';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'channels_send_policy_check') THEN
        ALTER TABLE channels ADD CONSTRAINT channels_send_policy_check
            CHECK (send_policy IN ('EVERYONE', 'ADMINS_ONLY'));
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_channels_workspace_created
    ON channels(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS direct_conversations (
    channel_id UUID PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
    workspace_id VARCHAR(36) NOT NULL,
    member_one_id VARCHAR(100) NOT NULL,
    member_two_id VARCHAR(100) NOT NULL,
    CHECK (member_one_id < member_two_id),
    UNIQUE (workspace_id, member_one_id, member_two_id)
);

INSERT INTO direct_conversations(channel_id, workspace_id, member_one_id, member_two_id)
SELECT c.id, c.workspace_id, MIN(cm.member_id), MAX(cm.member_id)
FROM channels c
JOIN channel_members cm ON cm.channel_id = c.id
WHERE c.type = 'DIRECT'
GROUP BY c.id, c.workspace_id
HAVING COUNT(*) = 2
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS channel_group_admins (
    channel_id UUID NOT NULL,
    member_id VARCHAR(100) NOT NULL,
    PRIMARY KEY (channel_id, member_id),
    FOREIGN KEY (channel_id, member_id)
        REFERENCES channel_members(channel_id, member_id) ON DELETE CASCADE
);

INSERT INTO channel_group_admins(channel_id, member_id)
SELECT id, created_by FROM channels WHERE type = 'GROUP'
ON CONFLICT DO NOTHING;