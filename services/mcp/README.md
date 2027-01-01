# Forge MCP and AI Review Service

The MCP service exposes Forge task-management tools and automated GitHub pull request reviews.

## Requirements

- Java 21
- Maven
- Running Forge API Gateway
- GitHub token with repository Pull requests and Issues read/write permissions
- Groq API key

## Environment variables

| Variable | Purpose | Default |
|---|---|---|
| FORGE_GATEWAY_URL | Gateway URL | http://localhost:8080 |
| FORGE_GATEWAY_TOKEN | Gateway token | local-dev-token |
| AI_BASE_URL | AI API base URL | https://api.groq.com/openai/v1 |
| GROQ_API_KEY | AI API key | None |
| AI_MODEL | AI model | openai/gpt-oss-20b |
| GITHUB_TOKEN | GitHub API token | None |
| GITHUB_WEBHOOK_SECRET | Webhook signing secret | None |

Never commit credentials or secrets.

## Implemented tools

The MCP endpoint registers `list_projects`, `list_tasks`, `my_tasks`, `get_task`, `search_tasks`, `create_task`, `update_task`, `assign_task`, `add_comment`, and `handoff_task`. `review_pull_request` accepts a supplied diff and calls the configured AI provider. Triage, Standup, and Nudge agents remain planned.

## Run locally

From the repository root, copy `services/mcp/.env.example` to `services/mcp/.env` if you do not already have a local file. Configure its values locally; keep `.env` ignored. In a terminal, load the file without echoing values and start the server:

```sh
set -a
. services/mcp/.env
set +a
cd services/mcp
mvn test
mvn spring-boot:run
```

The MCP endpoint is `/mcp` on port 8081. Task tools require a running Gateway and a locally configured token. GitHub reviews additionally require the AI provider key, GitHub API token, and webhook signing secret.

## GitHub webhook setup
1. Open repository Settings > Webhooks.
2. Set the payload URL to https://YOUR_PUBLIC_HOST/github/webhook.
3. Select application/json.
4. Set the webhook secret to GITHUB_WEBHOOK_SECRET.
5. Subscribe to Pull requests events.
6. Keep the webhook active.
For local development, expose port 8081 using:
npx --yes localtunnel --port 8081


Keep the tunnel running. Update the GitHub payload URL if the tunnel URL changes.
Review workflow
For pull_request events with actions opened, synchronize and reopened, Forge:
1. Verifies the GitHub HMAC signature.
2. Checks the delivery ID for duplicates.
3. Fetches the pull request diff.
4. Sends the diff and context to the AI provider.
5. Validates the structured review.
6. Posts the review as a GitHub pull request comment.
Other events and actions are ignored.

## Verified end-to-end test

- Repository: [forge-webhook-test](https://github.com/GauravGarg2087/forge-webhook-test); [test PR #1](https://github.com/GauravGarg2087/forge-webhook-test/pull/1).
- Webhook response: `{"pull_request":1,"status":"review_posted","repository":"GauravGarg2087/forge-webhook-test"}`.
- The Groq-generated review was successfully posted as a GitHub pull request comment.
- Local configuration requires `GITHUB_WEBHOOK_SECRET`, `GITHUB_TOKEN`, and `GROQ_API_KEY`. The GitHub token needs permission to read pull requests and create issue comments (Issues: write or Pull requests: write) in the test repository. Keep all credentials in the ignored local `.env` file.

Duplicate protection
Completed and in-progress delivery IDs are tracked in memory.
- Duplicate or simultaneous deliveries are ignored.
- Completed IDs are retained for up to 24 hours.
- The cache holds at most 10,000 completed IDs.
- Failed processing releases the ID so GitHub can retry.
The cache resets when the service restarts and is not shared across multiple instances. Multi-instance deployments need persistent shared storage.
Error handling
The webhook returns HTTP errors for invalid signatures, malformed payloads, missing configuration and upstream failures. Detailed diagnostics are logged without returning stack traces or credentials to GitHub.
Current limitations
- Reviews are ordinary PR comments, not inline annotations.
- Webhook processing is synchronous.
- AI reveiws support diffs up to 100,000 characters.
Duplicate protection is in-memory
