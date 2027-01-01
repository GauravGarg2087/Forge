package com.forge.mcp.github;

import java.io.IOException;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import tools.jackson.databind.JsonNode;

@Component
public class GitHubApiClient {

    private static final int MAX_DIFF_BYTES = 400_000;

    private final RestClient restClient;
    private final String token;
    private final Set<String> allowedRepositories;

    public GitHubApiClient(
            @Value("${forge.github.token:}") String token,
            @Value("${forge.github.allowed-repositories:}") String allowedRepositories) {
        this.token = token == null ? "" : token;
        this.allowedRepositories = Arrays.stream(allowedRepositories.split(","))
                .map(String::trim).filter(value -> !value.isBlank())
                .map(String::toLowerCase).collect(Collectors.toUnmodifiableSet());

        HttpClient httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5)).build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(httpClient);
        requestFactory.setReadTimeout(Duration.ofSeconds(20));
        this.restClient = RestClient.builder()
                .baseUrl("https://api.github.com")
                .requestFactory(requestFactory)
                .defaultHeader("Accept", "application/vnd.github+json")
                .defaultHeader("X-GitHub-Api-Version", "2022-11-28")
                .defaultHeader("Authorization", "Bearer " + token)
                .build();
    }

    private RestClient clientForToken(String projectToken) {
        HttpClient httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(httpClient);
        requestFactory.setReadTimeout(Duration.ofSeconds(20));
        return RestClient.builder()
                .baseUrl("https://api.github.com")
                .requestFactory(requestFactory)
                .defaultHeader("Accept", "application/vnd.github+json")
                .defaultHeader("X-GitHub-Api-Version", "2022-11-28")
                .defaultHeader("Authorization", "Bearer " + projectToken)
                .build();
    }

    public boolean isConfigured() {
        return !token.isBlank();
    }

    public boolean isAllowListConfigured() {
        return !allowedRepositories.isEmpty();
    }

    public boolean isRepositoryAllowed(String repository) {
        return allowedRepositories.contains(repository.toLowerCase());
    }

    public String fetchDiff(String owner, String repo, int number) {
        return restClient.get()
                .uri("/repos/{owner}/{repo}/pulls/{number}", owner, repo, number)
                .header("Accept", "application/vnd.github.v3.diff")
                .exchange((request, response) -> {
                    if (!response.getStatusCode().is2xxSuccessful()) {
                        throw new org.springframework.web.client.RestClientException(
                                "GitHub API returned HTTP " + response.getStatusCode().value());
                    }
                    try (var body = response.getBody()) {
                        byte[] diff = body.readNBytes(MAX_DIFF_BYTES + 1);
                        if (diff.length > MAX_DIFF_BYTES) {
                            throw new IllegalArgumentException("PR diff is too large to review.");
                        }
                        return new String(diff, StandardCharsets.UTF_8);
                    } catch (IOException exception) {
                        throw new org.springframework.web.client.RestClientException(
                                "Could not read GitHub PR diff", exception);
                    }
                });
    }

    public String fetchDiff(String owner, String repo, int number, String projectToken) {
        return clientForToken(projectToken).get()
                .uri("/repos/{owner}/{repo}/pulls/{number}", owner, repo, number)
                .header("Accept", "application/vnd.github.v3.diff")
                .exchange((request, response) -> {
                    if (!response.getStatusCode().is2xxSuccessful()) {
                        throw new org.springframework.web.client.RestClientException(
                                "GitHub API returned HTTP " + response.getStatusCode().value());
                    }
                    try (var body = response.getBody()) {
                        byte[] diff = body.readNBytes(MAX_DIFF_BYTES + 1);
                        if (diff.length > MAX_DIFF_BYTES) {
                            throw new IllegalArgumentException("PR diff is too large to review.");
                        }
                        return new String(diff, StandardCharsets.UTF_8);
                    } catch (IOException exception) {
                        throw new org.springframework.web.client.RestClientException(
                                "Could not read GitHub PR diff", exception);
                    }
                });
    }

    public boolean hasExistingReviewComment(
            String owner, String repo, int number, String marker) {
        for (int page = 1; page <= 5; page++) {
            JsonNode comments = restClient.get()
                    .uri("/repos/{owner}/{repo}/issues/{number}/comments?sort=created&direction=desc&per_page=100&page={page}",
                            owner, repo, number, page)
                    .retrieve().body(JsonNode.class);
            if (comments == null || !comments.isArray()) {
                throw new org.springframework.web.client.RestClientException(
                        "GitHub comments endpoint returned an invalid response");
            }
            for (JsonNode comment : comments) {
                if (comment.path("body").asText("").contains(marker)) return true;
            }
            if (comments.size() < 100) return false;
        }
        return false;
    }

    public boolean hasExistingReviewComment(String owner, String repo, int number, String marker, String projectToken) {
        JsonNode comments = clientForToken(projectToken).get()
                .uri("/repos/{owner}/{repo}/issues/{number}/comments?sort=created&direction=desc&per_page=100", owner, repo, number)
                .retrieve().body(JsonNode.class);
        if (comments == null || !comments.isArray()) return false;
        for (JsonNode comment : comments) {
            if (comment.path("body").asText("").contains(marker)) return true;
        }
        return false;
    }

    public JsonNode postReviewComment(String owner, String repo, int number, String body) {
        return restClient.post()
                .uri("/repos/{owner}/{repo}/issues/{number}/comments", owner, repo, number)
                .body(java.util.Map.of("body", body))
                .retrieve().body(JsonNode.class);
    }

    public JsonNode postReviewComment(String owner, String repo, int number, String body, String projectToken) {
        return clientForToken(projectToken).post()
                .uri("/repos/{owner}/{repo}/issues/{number}/comments", owner, repo, number)
                .body(java.util.Map.of("body", body))
                .retrieve().body(JsonNode.class);
    }
}