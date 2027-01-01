package com.forge.mcp.github;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClient;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import com.forge.mcp.ai.AiReviewClient;
import com.forge.mcp.ai.AiProviderException;

@RestController
@RequestMapping("/github")
public class GitHubWebhookController {

    private static final Logger log =
            LoggerFactory.getLogger(GitHubWebhookController.class);

    private static final int MAX_WEBHOOK_BODY_BYTES = 1_048_576;

    private final AiReviewClient aiReviewClient;
    private final ObjectMapper objectMapper;
    private final GitHubApiClient githubApiClient;
    private final WebhookDeliveryStore deliveryStore;
    private final String webhookSecret;
    private final String mcpInternalToken;
    private final RestClient gatewayClient;

    public GitHubWebhookController(
            AiReviewClient aiReviewClient,
            ObjectMapper objectMapper,
            GitHubApiClient githubApiClient,
            WebhookDeliveryStore deliveryStore,
            @Value("${forge.github.webhook-secret:}") String webhookSecret,
            @Value("${forge.gateway.url:http://localhost:8080}") String gatewayUrl,
            @Value("${forge.mcp.internal-token:}") String mcpInternalToken) {

        this.aiReviewClient = aiReviewClient;
        this.objectMapper = objectMapper;
        this.webhookSecret = webhookSecret;
        this.githubApiClient = githubApiClient;
        this.deliveryStore = deliveryStore;
        this.mcpInternalToken = mcpInternalToken;

        this.gatewayClient = RestClient.builder().baseUrl(gatewayUrl).build();
    }

    @PostMapping("/webhook")
    public ResponseEntity<?> handleWebhook(
            @RequestBody byte[] rawBody,
            @RequestHeader(value = "X-Hub-Signature-256", required = false)
            String signature,
            @RequestHeader(value = "X-GitHub-Event", required = false)
            String event,
            @RequestHeader(value = "X-GitHub-Delivery", required = false)
            String deliveryId) {

        if (rawBody == null || rawBody.length > MAX_WEBHOOK_BODY_BYTES) {
            return error(413, "Webhook payload is too large.");
        }

        if (webhookSecret.isBlank()) {
            log.debug("Using project-specific webhook secrets; no global MCP webhook secret is configured.");
        }

        if (!"pull_request".equals(event)) {
            return ResponseEntity.ok(Map.of("status", "ignored"));
        }

        final JsonNode payload;
        try {
            payload = objectMapper.readTree(rawBody);
        } catch (Exception exception) {
            log.warn("Rejected malformed GitHub webhook JSON.");
            return error(400, "Invalid JSON payload.");
        }

        if (payload == null || !payload.isObject()) {
            return error(400, "Invalid webhook payload.");
        }

        String action = payload.path("action").asText("");
        if (!action.equals("opened") && !action.equals("synchronize") && !action.equals("reopened")) {
            return ResponseEntity.ok(Map.of("status", "ignored"));
        }

        String fullName = payload.path("repository").path("full_name").asText("");
        if (!fullName.matches("[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}")) {
            if (!webhookSecret.isBlank() && !verifySignature(rawBody, signature, webhookSecret)) {
                return error(401, "Invalid webhook signature.");
            }
            return error(400, "Invalid repository information.");
        }

        JsonNode projectConfig;
        try {
            projectConfig = lookupProjectConfig(fullName);
        } catch (RestClientException exception) {
            if (webhookSecret.isBlank()) {
                log.error("Could not resolve project integration for repository {}", fullName);
                return error(404, "No enabled Forge project is configured for this repository.");
            }
            projectConfig = objectMapper.createObjectNode()
                    .put("ai_enabled", true)
                    .put("groq_model", "openai/gpt-oss-20b")
                    .put("webhook_secret", webhookSecret);
        }

        String projectWebhookSecret = projectConfig.path("webhook_secret").asText("");
        if (projectWebhookSecret.isBlank()) {
            log.error("Project webhook secret is not configured for {}", fullName);
            return error(503, "Project webhook is not configured.");
        }
        if (!verifySignature(rawBody, signature, projectWebhookSecret)) {
            log.warn("Rejected GitHub webhook with an invalid signature.");
            return error(401, "Invalid webhook signature.");
        }

        if (deliveryId == null || deliveryId.isBlank()) {
            return error(400, "Missing GitHub delivery ID.");
        }

        if (deliveryId.length() > 200 || !deliveryId.matches("[A-Za-z0-9-]+")) {
            return error(400, "Invalid GitHub delivery ID.");
        }

        try {
            if (!deliveryStore.claim(deliveryId)) {
                log.info("Ignoring duplicate or in-flight GitHub delivery {}.",
                        deliveryId);
                return ResponseEntity.ok(Map.of("status", "duplicate_ignored"));
            }
        } catch (IllegalStateException exception) {
            log.error("Could not access persistent webhook delivery state.", exception);
            return error(503, "Webhook delivery tracking is unavailable.");
        }

        boolean completed = false;

        try {
            ResponseEntity<?> response = processPullRequest(payload, projectConfig, deliveryId);
            completed = response.getStatusCode().is2xxSuccessful();
            return response;

        } catch (RestClientException exception) {
            log.error("GitHub API request failed for delivery {}: {}",
                    deliveryId, exception.getMessage());
            persistPullRequestReview(projectConfig, payload, "FAILED", "", "GitHub API request failed", deliveryId, "");
            return error(502, "An upstream GitHub API request failed.");

            } catch (AiProviderException exception) {
                log.error("AI review provider failed for delivery {}: {}",
                    deliveryId, exception.getMessage());
                if (exception.getMessage() != null
                    && exception.getMessage().contains("API key is missing")) {
                return error(503, "The AI review service is not configured.");
                }
                persistPullRequestReview(projectConfig, payload, "FAILED", "", "AI provider request failed", deliveryId, "");
                return error(502, "The AI review provider failed to produce a valid review.");

        } catch (IllegalArgumentException exception) {
            log.warn("Invalid pull request data for delivery {}: {}",
                    deliveryId, exception.getMessage());
            return error(422, "The pull request data could not be reviewed.");

        } catch (IllegalStateException exception) {
            log.error("AI review could not be completed for delivery {}: {}",
                    deliveryId, exception.getMessage());

            return error(502, "The AI review service returned an invalid response.");

        } catch (Exception exception) {
            log.error("Unexpected webhook processing failure for delivery {}.",
                    deliveryId, exception);
            persistPullRequestReview(projectConfig, payload, "FAILED", "", "Unexpected webhook processing failure", deliveryId, "");
            return error(500, "An internal error occurred while processing the webhook.");

        } finally {
            if (completed) {
                deliveryStore.complete(deliveryId);
            } else {
                deliveryStore.release(deliveryId);
            }
        }
    }

    private ResponseEntity<?> processPullRequest(JsonNode payload, JsonNode projectConfig, String deliveryId) {

        String githubToken = projectConfig.path("github_token").asText("");
        String groqApiKey = projectConfig.path("groq_api_key").asText("");
        String groqModel = projectConfig.path("groq_model").asText("openai/gpt-oss-20b");
        boolean projectSpecific = projectConfig.path("project_id").isTextual();
        if (projectSpecific && githubToken.isBlank()) {
            return error(503, "Project GitHub API token is not configured.");
        }
        if (projectSpecific && groqApiKey.isBlank()) {
            return error(503, "Project Groq API key is not configured.");
        }
        if (!projectConfig.path("ai_enabled").asBoolean(false)) {
            return ResponseEntity.ok(Map.of("status", "ai_review_disabled"));
        }

        String fullName = payload.path("repository")
                .path("full_name").asText("");

        String[] parts = fullName.split("/", 2);

        if (parts.length != 2
                || !parts[0].matches("[A-Za-z0-9_.-]{1,100}")
            || !parts[1].matches("[A-Za-z0-9_.-]{1,100}")
            || parts[0].equals(".") || parts[0].equals("..")
            || parts[1].equals(".") || parts[1].equals("..")) {
            return error(400, "Invalid repository information.");
        }

        if (githubApiClient.isAllowListConfigured() && !githubApiClient.isRepositoryAllowed(fullName)) {
            return error(403, "This repository is not allowed for automated reviews.");
        }

        String owner = parts[0];
        String repo = parts[1];

        JsonNode pullRequest = payload.path("pull_request");
        JsonNode numberNode = pullRequest.path("number");
        int number = numberNode.isIntegralNumber() ? numberNode.asInt(-1) : -1;
        String headSha = pullRequest.path("head").path("sha").asText("");
        String title = pullRequest.path("title").asText("");
        String description = pullRequest.path("body").isNull()
            ? "" : pullRequest.path("body").asText("");

        if (!pullRequest.isObject() || number <= 0
            || !headSha.matches("[A-Fa-f0-9]{40,64}")
            || !pullRequest.path("title").isTextual() || title.isBlank()
            || title.length() > 500
            || (!pullRequest.path("body").isNull()
                && !pullRequest.path("body").isTextual())
            || description.length() > 10_000) {
            return error(400, "Invalid pull request number.");
        }

        linkPullRequest(projectConfig, payload);
        persistPullRequestReview(projectConfig, payload, "RUNNING", "", "", deliveryId, "");
        String diff = projectSpecific
                ? githubApiClient.fetchDiff(owner, repo, number, githubToken)
                : githubApiClient.fetchDiff(owner, repo, number);

        if (diff == null || diff.isBlank()) {
            return ResponseEntity.ok(Map.of("status", "empty_diff"));
        }

        String marker = "<!-- forge-ai-review:" + fullName.toLowerCase()
                + "#" + number + ":" + headSha.toLowerCase() + " -->";
        boolean alreadyPosted = projectSpecific
                ? githubApiClient.hasExistingReviewComment(owner, repo, number, marker, githubToken)
                : githubApiClient.hasExistingReviewComment(owner, repo, number, marker);
        if (alreadyPosted) {
            return ResponseEntity.ok(Map.of("status", "review_already_posted"));
        }

        String context = """
                Repository: %s
                Pull request: #%d
                Title: %s
                Description: %s
                """.formatted(fullName, number, title, description);

        JsonNode review = projectSpecific
                ? aiReviewClient.review(diff, context, groqApiKey, groqModel)
                : aiReviewClient.review(diff, context);
        String comment = buildReviewComment(review) + "\n\n" + marker;
        if (comment.length() > 25_000) {
            return error(422, "The generated review is too large to post.");
        }

        JsonNode postedComment;
        if (projectSpecific) {
            postedComment = githubApiClient.postReviewComment(owner, repo, number, comment, githubToken);
        } else {
            postedComment = githubApiClient.postReviewComment(owner, repo, number, comment);
        }
        String commentUrl = postedComment == null ? "" : postedComment.path("html_url").asText(postedComment.path("url").asText(""));
        persistPullRequestReview(projectConfig, payload, "COMPLETED", review.path("summary").asText(""), "", deliveryId, commentUrl);

        log.info("Posted AI review for {}/{} PR #{}.",
                owner, repo, number);

        return ResponseEntity.ok(Map.of(
                "status", "review_posted",
                "repository", fullName,
                "pull_request", number
        ));
    }

    private void persistPullRequestReview(JsonNode projectConfig, JsonNode payload, String status, String summary, String errorMessage, String deliveryId) {
        persistPullRequestReview(projectConfig, payload, status, summary, errorMessage, deliveryId, "");
    }

    private void persistPullRequestReview(JsonNode projectConfig, JsonNode payload, String status, String summary, String errorMessage, String deliveryId, String commentUrl) {
        if (projectConfig == null) return;
        String projectId = projectConfig.path("project_id").asText("");
        String workspaceId = projectConfig.path("workspace_id").asText("");
        if (projectId.isBlank() || workspaceId.isBlank()) return;
        JsonNode pr = payload.path("pull_request");
        String repo = payload.path("repository").path("full_name").asText("").toLowerCase();
        int number = pr.path("number").asInt(-1);
        String sha = pr.path("head").path("sha").asText("");
        if (number <= 0 || sha.isBlank()) return;
        Map<String, Object> body = Map.of(
                "project_id", projectId, "workspace_id", workspaceId,
                "repository", repo, "pull_request_number", number, "head_sha", sha,
                "delivery_id", deliveryId == null ? "" : deliveryId,
                "status", status, "summary", summary == null ? "" : summary,
                "comment_url", commentUrl == null ? "" : commentUrl, "error_message", errorMessage == null ? "" : errorMessage
        );
        try {
            gatewayClient.post().uri("/internal/pull-request/review")
                    .header("X-Forge-MCP-Internal-Token", mcpInternalToken)
                    .body(body).retrieve().toBodilessEntity();
        } catch (RestClientException exception) {
            log.error("Could not persist pull request review lifecycle for {}/{}", repo, number);
        }
    }

    private void linkPullRequest(JsonNode projectConfig, JsonNode payload) {
        if (projectConfig == null) return;
        String projectId = projectConfig.path("project_id").asText("");
        String workspaceId = projectConfig.path("workspace_id").asText("");
        if (projectId.isBlank() || workspaceId.isBlank()) return;
        JsonNode pr = payload.path("pull_request");
        int number = pr.path("number").asInt(-1);
        String sha = pr.path("head").path("sha").asText("");
        if (number <= 0 || sha.isBlank()) return;
        Map<String, Object> body = Map.of(
                "project_id", projectId, "workspace_id", workspaceId, "task_id", "",
                "repository", payload.path("repository").path("full_name").asText("").toLowerCase(),
                "pull_request_number", number, "head_sha", sha
        );
        try {
            gatewayClient.post().uri("/internal/pull-request/link")
                    .header("X-Forge-MCP-Internal-Token", mcpInternalToken)
                    .body(body).retrieve().toBodilessEntity();
        } catch (RestClientException exception) {
            log.error("Could not persist pull request link");
        }
    }

    private boolean verifySignature(byte[] body, String signature) {
        return verifySignature(body, signature, webhookSecret);
    }

    private boolean verifySignature(byte[] body, String signature, String secret) {
        if (signature == null || !signature.matches("sha256=[0-9a-f]{64}")) {
            return false;
        }

        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(
                    secret.getBytes(StandardCharsets.UTF_8),
                    "HmacSHA256"
            ));

            String expected = "sha256=" +
                    HexFormat.of().formatHex(mac.doFinal(body));

            return MessageDigest.isEqual(
                    expected.getBytes(StandardCharsets.UTF_8),
                    signature.getBytes(StandardCharsets.UTF_8)
            );
        } catch (Exception exception) {
            log.error("Unable to verify GitHub webhook signature.", exception);
            return false;
        }
    }

    private ResponseEntity<Map<String, String>> error(
            int status, String message) {
        return ResponseEntity.status(status)
                .body(Map.of("error", message));
    }

    private String buildReviewComment(JsonNode review) {
        StringBuilder comment = new StringBuilder();

        comment.append("## Forge AI Code Review\n\n");
        comment.append("**Summary:** ")
                .append(review.path("summary").asText("No summary"))
                .append("\n\n");

        comment.append("**Overall risk:** ")
                .append(review.path("overall_risk").asText("UNKNOWN"))
                .append("\n\n");

        JsonNode findings = review.path("findings");

        if (!findings.isArray() || findings.isEmpty()) {
            comment.append("No actionable issues found. Great work!\n");
            comment.append("\n---\n*Generated by Forge AI Review.*");
            return comment.toString();
        }

        comment.append("### Findings\n\n");

        for (JsonNode finding : findings) {
            comment.append("#### ")
                    .append(finding.path("severity").asText("UNKNOWN"))
                    .append(": ")
                    .append(finding.path("title").asText("Issue"))
                    .append("\n\n");

            comment.append("- **File:** `")
                    .append(finding.path("file").asText("Unknown"))
                    .append("`\n");

            comment.append("- **Line:** ")
                    .append(finding.path("line").asText("Unknown"))
                    .append("\n\n");

            comment.append(finding.path("description").asText(""))
                    .append("\n\n");

            comment.append("**Suggestion:** ")
                    .append(finding.path("suggestion").asText(""))
                    .append("\n\n");
        }

        comment.append("---\n*Generated by Forge AI Review.*");
        return comment.toString();
    }

    private JsonNode lookupProjectConfig(String fullName) {
        if (mcpInternalToken.isBlank()) {
            throw new RestClientException("MCP internal token is not configured.");
        }
        return gatewayClient.get()
                .uri("/internal/project-integration/repository/{repository}", fullName)
                .header("X-Forge-MCP-Internal-Token", mcpInternalToken)
                .retrieve()
                .body(JsonNode.class);
    }
}
