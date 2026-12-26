package com.forge.mcp.github;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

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
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import com.forge.mcp.ai.AiReviewClient;

@RestController
@RequestMapping("/github")
public class GitHubWebhookController {

    private static final Logger log =
            LoggerFactory.getLogger(GitHubWebhookController.class);

    private static final long DELIVERY_TTL_MS = 24L * 60 * 60 * 1000;
    private static final int MAX_CACHED_DELIVERIES = 10_000;

    private final AiReviewClient aiReviewClient;
    private final ObjectMapper objectMapper;
    private final RestClient githubClient;
    private final String token;
    private final String webhookSecret;

    /*
     * In-memory delivery tracking.
     * Access is synchronized so simultaneous retries cannot both claim
     * the same delivery.
     */
    private final Map<String, Long> completedDeliveries =
            new LinkedHashMap<>();
    private final Set<String> inFlightDeliveries = new HashSet<>();

    public GitHubWebhookController(
            AiReviewClient aiReviewClient,
            ObjectMapper objectMapper,
            @Value("${forge.github.token:}") String token,
            @Value("${forge.github.webhook-secret:}") String webhookSecret) {

        this.aiReviewClient = aiReviewClient;
        this.objectMapper = objectMapper;
        this.token = token;
        this.webhookSecret = webhookSecret;

        this.githubClient = RestClient.builder()
                .baseUrl("https://api.github.com")
                .defaultHeader("Accept", "application/vnd.github+json")
                .defaultHeader("X-GitHub-Api-Version", "2022-11-28")
                .defaultHeader("Authorization", "Bearer " + token)
                .build();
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

        if (webhookSecret.isBlank()) {
            log.error("GitHub webhook secret is not configured.");
            return error(503, "Webhook is not configured.");
        }

        if (!verifySignature(rawBody, signature)) {
            log.warn("Rejected GitHub webhook with an invalid signature.");
            return error(401, "Invalid webhook signature.");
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

        if (!action.equals("opened")
                && !action.equals("synchronize")
                && !action.equals("reopened")) {
            return ResponseEntity.ok(Map.of("status", "ignored"));
        }

        if (deliveryId == null || deliveryId.isBlank()) {
            return error(400, "Missing GitHub delivery ID.");
        }

        if (!claimDelivery(deliveryId)) {
            log.info("Ignoring duplicate or in-flight GitHub delivery {}.",
                    deliveryId);
            return ResponseEntity.ok(Map.of("status", "duplicate_ignored"));
        }

        boolean completed = false;

        try {
            ResponseEntity<?> response = processPullRequest(payload);
            completed = response.getStatusCode().is2xxSuccessful();
            return response;

        } catch (RestClientException exception) {
            log.error("GitHub API request failed for delivery {}: {}",
                    deliveryId, exception.getMessage());
            return error(502, "An upstream GitHub API request failed.");

        } catch (IllegalArgumentException exception) {
            log.warn("Invalid pull request data for delivery {}: {}",
                    deliveryId, exception.getMessage());
            return error(422, "The pull request data could not be reviewed.");

        } catch (IllegalStateException exception) {
            log.error("AI review could not be completed for delivery {}: {}",
                    deliveryId, exception.getMessage());

            if (exception.getMessage() != null
                    && exception.getMessage().contains("API key is missing")) {
                return error(503, "The AI review service is not configured.");
            }

            return error(502, "The AI review service returned an invalid response.");

        } catch (Exception exception) {
            log.error("Unexpected webhook processing failure for delivery {}.",
                    deliveryId, exception);
            return error(500, "An internal error occurred while processing the webhook.");

        } finally {
            if (completed) {
                completeDelivery(deliveryId);
            } else {
                releaseDelivery(deliveryId);
            }
        }
    }

    private ResponseEntity<?> processPullRequest(JsonNode payload) {

        if (token.isBlank()) {
            return error(503, "GitHub API token is not configured.");
        }

        String fullName = payload.path("repository")
                .path("full_name").asText("");

        String[] parts = fullName.split("/", 2);

        if (parts.length != 2
                || parts[0].isBlank()
                || parts[1].isBlank()) {
            return error(400, "Invalid repository information.");
        }

        String owner = parts[0];
        String repo = parts[1];

        JsonNode pullRequest = payload.path("pull_request");
        int number = pullRequest.path("number")
                .asInt(payload.path("number").asInt());

        if (number <= 0) {
            return error(400, "Invalid pull request number.");
        }

        String diff = githubClient.get()
                .uri("/repos/{owner}/{repo}/pulls/{number}",
                        owner, repo, number)
                .header("Accept", "application/vnd.github.v3.diff")
                .retrieve()
                .body(String.class);

        if (diff == null || diff.isBlank()) {
            return ResponseEntity.ok(Map.of("status", "empty_diff"));
        }

        String title = pullRequest.path("title").asText("");
        String description = pullRequest.path("body").asText("");

        String context = """
                Repository: %s
                Pull request: #%d
                Title: %s
                Description: %s
                """.formatted(fullName, number, title, description);

        JsonNode review = aiReviewClient.review(diff, context);
        String comment = buildReviewComment(review);

        githubClient.post()
                .uri("/repos/{owner}/{repo}/issues/{number}/comments",
                        owner, repo, number)
                .body(Map.of("body", comment))
                .retrieve()
                .toBodilessEntity();

        log.info("Posted AI review for {}/{} PR #{}.",
                owner, repo, number);

        return ResponseEntity.ok(Map.of(
                "status", "review_posted",
                "repository", fullName,
                "pull_request", number
        ));
    }

    private boolean verifySignature(byte[] body, String signature) {
        if (signature == null || !signature.startsWith("sha256=")) {
            return false;
        }

        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(
                    webhookSecret.getBytes(StandardCharsets.UTF_8),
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

    private synchronized boolean claimDelivery(String deliveryId) {
        pruneCompletedDeliveries();

        if (completedDeliveries.containsKey(deliveryId)
                || inFlightDeliveries.contains(deliveryId)) {
            return false;
        }

        inFlightDeliveries.add(deliveryId);
        return true;
    }

    private synchronized void completeDelivery(String deliveryId) {
        inFlightDeliveries.remove(deliveryId);
        completedDeliveries.put(deliveryId, System.currentTimeMillis());
        pruneCompletedDeliveries();
    }

    private synchronized void releaseDelivery(String deliveryId) {
        inFlightDeliveries.remove(deliveryId);
    }

    private void pruneCompletedDeliveries() {
        long cutoff = System.currentTimeMillis() - DELIVERY_TTL_MS;

        Iterator<Map.Entry<String, Long>> iterator =
                completedDeliveries.entrySet().iterator();

        while (iterator.hasNext()) {
            if (iterator.next().getValue() < cutoff) {
                iterator.remove();
            }
        }

        while (completedDeliveries.size() > MAX_CACHED_DELIVERIES) {
            String oldest = completedDeliveries.keySet().iterator().next();
            completedDeliveries.remove(oldest);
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
}
