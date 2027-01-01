package com.forge.mcp.github;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import tools.jackson.databind.JsonNode;

@Component
public class ProjectIntegrationLookup {

    private final RestClient gatewayClient;
    private final String mcpInternalToken;

    public ProjectIntegrationLookup(
            @Value("${forge.gateway.url:http://localhost:8080}") String gatewayUrl,
            @Value("${forge.mcp.internal-token:}") String mcpInternalToken) {
        this.gatewayClient = RestClient.builder().baseUrl(gatewayUrl).build();
        this.mcpInternalToken = mcpInternalToken == null ? "" : mcpInternalToken;
    }

    public JsonNode lookup(String repository) {
        if (mcpInternalToken.isBlank()) {
            throw new IllegalStateException("MCP internal token is not configured.");
        }
        return gatewayClient.get()
                .uri("/internal/project-integration/repository/{repository}", repository)
                .header("X-Forge-MCP-Internal-Token", mcpInternalToken)
                .retrieve()
                .body(JsonNode.class);
    }
}
