package com.forge.mcp.github;

import java.io.IOException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Base64;
import java.util.Iterator;
import java.util.Map;
import java.util.Properties;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class WebhookDeliveryStore {

    private static final long COMPLETED_TTL_MS = 24L * 60 * 60 * 1000;
    private static final long STALE_CLAIM_MS = 15L * 60 * 1000;
    private static final int MAX_DELIVERIES = 20_000;

    private final Path storePath;
    private final Properties entries = new Properties();

    public WebhookDeliveryStore(
            @Value("${forge.github.delivery-store:./data/webhook-deliveries.properties}")
            String storePath) {
        this.storePath = Path.of(storePath).toAbsolutePath().normalize();
        load();
    }

    public synchronized boolean claim(String deliveryId) {
        long now = System.currentTimeMillis();
        prune(now);
        String key = key(deliveryId);
        String existing = entries.getProperty(key);
        if (existing != null) {
            String[] parts = existing.split("\\|", 2);
            long timestamp = parseTime(parts);
            if (parts[0].equals("COMPLETED")
                    || (parts[0].equals("PENDING") && now - timestamp < STALE_CLAIM_MS)) {
                return false;
            }
        }
        entries.setProperty(key, "PENDING|" + now);
        persist();
        return true;
    }

    public synchronized void complete(String deliveryId) {
        entries.setProperty(key(deliveryId), "COMPLETED|" + System.currentTimeMillis());
        prune(System.currentTimeMillis());
        persist();
    }

    public synchronized void release(String deliveryId) {
        entries.remove(key(deliveryId));
        persist();
    }

    private void load() {
        if (!Files.exists(storePath)) return;
        try (var input = Files.newInputStream(storePath)) {
            entries.load(input);
            prune(System.currentTimeMillis());
        } catch (IOException exception) {
            throw new IllegalStateException("Could not load webhook delivery state", exception);
        }
    }

    private void prune(long now) {
        Iterator<Map.Entry<Object, Object>> iterator = entries.entrySet().iterator();
        while (iterator.hasNext()) {
            Map.Entry<Object, Object> entry = iterator.next();
            String[] parts = entry.getValue().toString().split("\\|", 2);
            long timestamp = parseTime(parts);
            long ttl = parts.length > 0 && parts[0].equals("PENDING")
                    ? STALE_CLAIM_MS : COMPLETED_TTL_MS;
            if (now - timestamp >= ttl) iterator.remove();
        }
        while (entries.size() > MAX_DELIVERIES) {
            Iterator<Object> oldest = entries.keySet().iterator();
            oldest.next();
            oldest.remove();
        }
    }

    private void persist() {
        try {
            Files.createDirectories(storePath.getParent());
            Path temporary = Files.createTempFile(storePath.getParent(), "deliveries-", ".tmp");
            try {
                try (var output = Files.newOutputStream(temporary)) {
                    entries.store(output, "Forge GitHub webhook delivery state");
                }
                try {
                    Files.move(temporary, storePath, StandardCopyOption.ATOMIC_MOVE,
                            StandardCopyOption.REPLACE_EXISTING);
                } catch (AtomicMoveNotSupportedException exception) {
                    Files.move(temporary, storePath, StandardCopyOption.REPLACE_EXISTING);
                }
            } finally {
                Files.deleteIfExists(temporary);
            }
        } catch (IOException exception) {
            throw new IllegalStateException("Could not persist webhook delivery state", exception);
        }
    }

    private static long parseTime(String[] parts) {
        if (parts.length != 2) return 0;
        try {
            return Long.parseLong(parts[1]);
        } catch (NumberFormatException exception) {
            return 0;
        }
    }

    private static String key(String deliveryId) {
        return Base64.getUrlEncoder().withoutPadding()
                .encodeToString(deliveryId.getBytes(java.nio.charset.StandardCharsets.UTF_8));
    }
}