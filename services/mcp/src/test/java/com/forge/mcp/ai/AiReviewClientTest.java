package com.forge.mcp.ai;

import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import tools.jackson.databind.json.JsonMapper;

class AiReviewClientTest {

    @Test
    void reportsProviderHttpFailureSeparately() throws IOException {
        HttpServer server = server(503, "temporarily unavailable");
        try {
            server.start();
            AiReviewClient client = client(server);
            assertThrows(AiProviderException.class,
                    () -> client.review("diff", "test context"));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void rejectsMalformedOrOutOfRangeGeneratedReview() throws IOException {
        HttpServer server = server(200,
                "{\"choices\":[{\"message\":{\"content\":\"{\\\"summary\\\":\\\"\\\",\\\"overall_risk\\\":\\\"LOW\\\",\\\"findings\\\":[]}\"}}]}");
        try {
            server.start();
            AiReviewClient client = client(server);
            assertThrows(AiProviderException.class,
                    () -> client.review("diff", "test context"));
        } finally {
            server.stop(0);
        }
    }

    private static AiReviewClient client(HttpServer server) {
        return new AiReviewClient(JsonMapper.builder().build(),
                "http://127.0.0.1:" + server.getAddress().getPort(), "unit-test-key", "test-model");
    }

    private static HttpServer server(int status, String body) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/chat/completions", exchange -> {
            exchange.getRequestBody().readAllBytes();
            byte[] response = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, response.length);
            exchange.getResponseBody().write(response);
            exchange.close();
        });
        return server;
    }
}