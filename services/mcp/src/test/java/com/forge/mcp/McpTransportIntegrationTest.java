package com.forge.mcp;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "forge.mcp.access-token=mcp-test-access-token-with-32-char-minimum",
        "forge.gateway.token=mcp-test-gateway-token",
        "forge.github.delivery-store=${java.io.tmpdir}/forge-mcp-transport-test.properties"
})
class McpTransportIntegrationTest {

        @LocalServerPort
        private int port;

    @Test
        void authenticatedStreamableHttpRegistersToolsAndRejectsUnauthenticatedClients() throws Exception {
        HttpClient client = HttpClient.newHttpClient();
        URI endpoint = URI.create("http://localhost:" + port + "/mcp");
        HttpResponse<String> unauthenticated = client.send(
                HttpRequest.newBuilder(endpoint).GET().build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(401, unauthenticated.statusCode());

        String initializeBody = """
                {"jsonrpc":"2.0","id":1,"method":"initialize","params":{
                  "protocolVersion":"2025-03-26","capabilities":{},
                  "clientInfo":{"name":"forge-test-client","version":"1.0"}}}
                """;
        HttpResponse<String> initialized = client.send(post(endpoint, initializeBody, null),
                HttpResponse.BodyHandlers.ofString());
        assertTrue(initialized.statusCode() >= 200 && initialized.statusCode() < 300,
                initialized.body());
        String sessionId = initialized.headers().firstValue("Mcp-Session-Id").orElse(null);
        assertNotNull(sessionId);

        String listBody = "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\",\"params\":{}}";
        HttpResponse<String> tools = client.send(post(endpoint, listBody, sessionId),
                HttpResponse.BodyHandlers.ofString());
        assertTrue(tools.statusCode() >= 200 && tools.statusCode() < 300, tools.body());
        String body = tools.body() == null ? "" : tools.body();
        for (String tool : List.of("list_projects", "create_task", "review_pull_request",
                "triage_task", "project_standup", "nudge_overdue_tasks")) {
            assertTrue(body.contains(tool), "Missing registered MCP tool: " + tool + " in " + body);
        }
    }

        private static HttpRequest post(URI endpoint, String body, String sessionId) {
                HttpRequest.Builder request = HttpRequest.newBuilder(endpoint)
                                .header("Authorization", "Bearer mcp-test-access-token-with-32-char-minimum")
                                .header("Content-Type", "application/json")
                                .header("Accept", "application/json, text/event-stream")
                                .POST(HttpRequest.BodyPublishers.ofString(body));
                if (sessionId != null) {
                        request.header("MCP-Protocol-Version", "2025-03-26");
                        request.header("Mcp-Session-Id", sessionId);
                }
                return request.build();
        }
}