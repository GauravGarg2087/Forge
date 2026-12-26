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

## Run locally

From services/mcp:

```bash
read -rsp "Groq API key: " GROQ_API_KEY; echo
export GROQ_API_KEY
read -rsp "GitHub token: " GITHUB_TOKEN; echo
export GITHUB_TOKEN
read -rsp "Webhook secret: " GITHUB_WEBHOOK_SECRET; echo
export GITHUB_WEBHOOK_SECRET
mvn spring-boot:run
The service listens on port 8081.
GitHub webhook setup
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
