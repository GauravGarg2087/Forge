package com.forge.mcp.github;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Path;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class WebhookDeliveryStoreTest {

    @TempDir
    Path directory;

    @Test
    void completedDeliveriesSurviveStoreRecreation() {
        String path = directory.resolve("deliveries.properties").toString();
        WebhookDeliveryStore first = new WebhookDeliveryStore(path);

        assertTrue(first.claim("delivery-123"));
        first.complete("delivery-123");

        WebhookDeliveryStore afterRestart = new WebhookDeliveryStore(path);
        assertFalse(afterRestart.claim("delivery-123"));
    }

    @Test
    void failedDeliveryCanBeRetried() {
        WebhookDeliveryStore store = new WebhookDeliveryStore(
                directory.resolve("deliveries.properties").toString());

        assertTrue(store.claim("retry-me"));
        store.release("retry-me");
        assertTrue(store.claim("retry-me"));
    }
}