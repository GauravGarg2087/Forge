package com.forge.mcp.github;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.concurrent.atomic.AtomicReference;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.client.RestClientException;

import com.forge.mcp.ai.AiProviderException;
import com.forge.mcp.ai.AiReviewClient;

import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import com.sun.net.httpserver.HttpServer;

class GitHubWebhookControllerTest {

    private static final String SECRET = "webhook-test-secret";
    private static final String REPOSITORY = "forge-team/sample";
    private static final String SHA = "0123456789abcdef0123456789abcdef01234567";

    @TempDir
    Path directory;

    private AiReviewClient aiReviewClient;
    private GitHubApiClient githubApiClient;
    private ObjectMapper objectMapper;
    private WebhookDeliveryStore deliveryStore;
    private GitHubWebhookController controller;

    @BeforeEach
    void setUp() {
        aiReviewClient = org.mockito.Mockito.mock(AiReviewClient.class);
        githubApiClient = org.mockito.Mockito.mock(GitHubApiClient.class);
        objectMapper = JsonMapper.builder().build();
        deliveryStore = new WebhookDeliveryStore(
                directory.resolve("deliveries.properties").toString());
        controller = new GitHubWebhookController(
                aiReviewClient, objectMapper, githubApiClient, deliveryStore, SECRET, "http://127.0.0.1:1", "unit-test-internal-token");
        when(githubApiClient.isConfigured()).thenReturn(true);
        when(githubApiClient.isAllowListConfigured()).thenReturn(true);
        when(githubApiClient.isRepositoryAllowed(REPOSITORY)).thenReturn(true);
    }

    @Test
    void rejectsInvalidSignatureAndDoesNotCallProviders() {
        var response = send("{\"action\":\"opened\"}", "sha256=bad", "d-invalid");

        assertEquals(401, response.getStatusCode().value());
        verify(githubApiClient, never()).fetchDiff(org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyInt());
    }

    @Test
    void rejectsMalformedSignedJson() throws Exception {
        String body = "{";
        var response = send(body, sign(body), "d-malformed");

        assertEquals(400, response.getStatusCode().value());
        assertTrue(deliveryStore.claim("d-malformed"));
    }

    @Test
    void ignoresDeliveryAlreadyPersistedAsComplete() throws Exception {
        deliveryStore.claim("d-duplicate");
        deliveryStore.complete("d-duplicate");

        var response = send(validPayload(), sign(validPayload()), "d-duplicate");

        assertEquals(200, response.getStatusCode().value());
        assertEquals("duplicate_ignored", response.getBody().get("status"));
        verify(githubApiClient, never()).fetchDiff(org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyInt());
    }

    @Test
    void returnsDistinctGitHubUpstreamFailureAndReleasesDeliveryForRetry() throws Exception {
        when(githubApiClient.fetchDiff("forge-team", "sample", 12))
                .thenThrow(new RestClientException("upstream unavailable"));
        String body = validPayload();

        var response = send(body, sign(body), "d-github-failure");

        assertEquals(502, response.getStatusCode().value());
        assertTrue(deliveryStore.claim("d-github-failure"));
    }

    @Test
    void returnsDistinctAiProviderFailureAndReleasesDeliveryForRetry() throws Exception {
        when(githubApiClient.fetchDiff("forge-team", "sample", 12)).thenReturn("diff --git a/a b/a");
        when(githubApiClient.hasExistingReviewComment(org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyInt(),
                org.mockito.ArgumentMatchers.anyString())).thenReturn(false);
        doThrow(new AiProviderException("provider unavailable"))
                .when(aiReviewClient).review(org.mockito.ArgumentMatchers.anyString(),
                        org.mockito.ArgumentMatchers.anyString());
        String body = validPayload();

        var response = send(body, sign(body), "d-ai-failure");

        assertEquals(502, response.getStatusCode().value());
        assertTrue(deliveryStore.claim("d-ai-failure"));
        verify(githubApiClient, never()).postReviewComment(org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyInt(),
                org.mockito.ArgumentMatchers.anyString());
    }

    @Test
    void postsOneMarkedCommentAndPersistsSuccessfulDelivery() throws Exception {
        when(githubApiClient.fetchDiff("forge-team", "sample", 12)).thenReturn("diff --git a/a b/a");
        when(githubApiClient.hasExistingReviewComment(org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyInt(),
                org.mockito.ArgumentMatchers.anyString())).thenReturn(false);
        when(aiReviewClient.review(org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString()))
                .thenReturn(objectMapper.readTree("{\"summary\":\"Looks sound\",\"overall_risk\":\"LOW\",\"findings\":[]}"));
        String body = validPayload();

        var response = send(body, sign(body), "d-success");

        assertEquals(200, response.getStatusCode().value());
        assertEquals("review_posted", response.getBody().get("status"));
        verify(githubApiClient).postReviewComment(eq("forge-team"), eq("sample"), eq(12),
                contains("forge-ai-review:" + REPOSITORY + "#12:" + SHA));

        var duplicate = send(body, sign(body), "d-success");
        assertEquals("duplicate_ignored", duplicate.getBody().get("status"));
    }

    @Test
    void rejectsInvalidPullRequestPayloadAndOversizedBody() throws Exception {
        String invalid = "{\"action\":\"opened\",\"repository\":{},\"pull_request\":{}}";
        assertEquals(400, send(invalid, sign(invalid), "d-invalid-payload").getStatusCode().value());

        byte[] oversized = new byte[1_048_577];
        assertEquals(413, controller.handleWebhook(oversized, "bad", "pull_request", "d-large")
                .getStatusCode().value());
    }

    @Test
    void rejectsRepositoryOutsideAllowList() throws Exception {
        when(githubApiClient.isRepositoryAllowed(REPOSITORY)).thenReturn(false);
        String body = validPayload();

        var response = send(body, sign(body), "d-forbidden-repo");

        assertEquals(403, response.getStatusCode().value());
    }

    @Test
    void selectsProjectSpecificModelAndCredentials() throws Exception {
        when(githubApiClient.isAllowListConfigured()).thenReturn(false);
        when(githubApiClient.fetchDiff("my-org", "my-repo", 12)).thenReturn("diff --git a/a b/a");
        when(githubApiClient.hasExistingReviewComment(eq("my-org"), eq("my-repo"), eq(12),
                org.mockito.ArgumentMatchers.anyString())).thenReturn(false);
        when(aiReviewClient.review(org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString()))
                .thenReturn(objectMapper.readTree("{\"summary\":\"Project review\",\"overall_risk\":\"LOW\",\"findings\":[]}"));
        when(githubApiClient.postReviewComment(eq("my-org"), eq("my-repo"), eq(12),
                org.mockito.ArgumentMatchers.contains("forge-ai-review:")))
                .thenReturn(objectMapper.readTree("{\"html_url\":\"https://github.com/my-org/my-repo/pull/12#issuecomment-1\"}"));

        String body = validPayload();
        body = body.replace("forge-team/sample", "my-org/my-repo");
        var response = send(body, sign(body), "d-project-specific");

        assertEquals(200, response.getStatusCode().value());
        verify(githubApiClient).postReviewComment(eq("my-org"), eq("my-repo"), eq(12),
                org.mockito.ArgumentMatchers.contains("forge-ai-review:" + "my-org/my-repo" + "#12:" + SHA));
    }

    @Test
    void usesProjectCredentialsForSignedPullRequestReview() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        String secret = "project-webhook-secret";
        String config = "{\"project_id\":\"project-1\",\"workspace_id\":\"workspace-1\",\"ai_enabled\":true,\"groq_model\":\"openai/project-model\",\"github_token\":\"project-github-token\",\"webhook_secret\":\"" + secret + "\",\"groq_api_key\":\"project-groq-key\"}";
        server.createContext("/internal/project-integration/repository/", exchange -> {
            byte[] body = config.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        AtomicReference<String> persistedReview = new AtomicReference<>("");
        server.createContext("/internal/pull-request/", exchange -> {
            persistedReview.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] body = "{}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        try {
            GitHubWebhookController projectController = new GitHubWebhookController(
                    aiReviewClient, objectMapper, githubApiClient, new WebhookDeliveryStore(directory.resolve("project-deliveries.properties").toString()), "",
                    "http://127.0.0.1:" + server.getAddress().getPort(), "unit-test-internal-token");
            String body = validPayload();
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            String signature = "sha256=" + HexFormat.of().formatHex(mac.doFinal(body.getBytes(StandardCharsets.UTF_8)));

            when(githubApiClient.fetchDiff("forge-team", "sample", 12, "project-github-token")).thenReturn("diff --git a/a b/a");
            when(githubApiClient.hasExistingReviewComment(eq("forge-team"), eq("sample"), eq(12),
                    org.mockito.ArgumentMatchers.anyString(), eq("project-github-token"))).thenReturn(false);
            when(aiReviewClient.review(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyString(),
                    eq("project-groq-key"), eq("openai/project-model"))).thenReturn(objectMapper.readTree("{\"summary\":\"Project review\",\"overall_risk\":\"LOW\",\"findings\":[]}"));
            when(githubApiClient.postReviewComment(eq("forge-team"), eq("sample"), eq(12),
                    org.mockito.ArgumentMatchers.anyString(), eq("project-github-token")))
                    .thenReturn(objectMapper.readTree("{\"html_url\":\"https://github.com/forge-team/sample/pull/12#issuecomment-77\"}"));

            var response = projectController.handleWebhook(body.getBytes(StandardCharsets.UTF_8), signature, "pull_request", "d-project-review");
            assertEquals(200, response.getStatusCode().value());
            verify(githubApiClient).fetchDiff("forge-team", "sample", 12, "project-github-token");
            verify(aiReviewClient).review(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyString(), eq("project-groq-key"), eq("openai/project-model"));
            assertTrue(persistedReview.get().contains("https://github.com/forge-team/sample/pull/12#issuecomment-77"));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void processesSynchronizeForExistingPullRequest() throws Exception {
        String body = validPayload().replace("\"opened\"", "\"synchronize\"");
        when(githubApiClient.fetchDiff("forge-team", "sample", 12)).thenReturn("diff --git a/a b/a");
        when(githubApiClient.hasExistingReviewComment(org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyInt(),
                org.mockito.ArgumentMatchers.anyString())).thenReturn(false);
        when(aiReviewClient.review(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyString()))
                .thenReturn(objectMapper.readTree("{\"summary\":\"Updated commit review\",\"overall_risk\":\"LOW\",\"findings\":[]}"));

        var response = send(body, sign(body), "d-synchronize");
        assertEquals(200, response.getStatusCode().value());
        verify(githubApiClient).fetchDiff("forge-team", "sample", 12);
    }

    private org.springframework.http.ResponseEntity<java.util.Map<String, String>> send(
            String body, String signature, String deliveryId) {
        return (org.springframework.http.ResponseEntity<java.util.Map<String, String>>) controller.handleWebhook(
                body.getBytes(StandardCharsets.UTF_8), signature, "pull_request", deliveryId);
    }

    private static String validPayload() {
        return "{\"action\":\"opened\",\"repository\":{\"full_name\":\"" + REPOSITORY
                + "\"},\"pull_request\":{\"number\":12,\"title\":\"Review me\",\"body\":\"\","
                + "\"head\":{\"sha\":\"" + SHA + "\"}}}";
    }

    private static String sign(String body) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return "sha256=" + HexFormat.of().formatHex(mac.doFinal(body.getBytes(StandardCharsets.UTF_8)));
    }
}