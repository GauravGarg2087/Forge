package com.forge.mcp.tools;

import java.util.Map;

import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

@Component
public class ForgeTaskTools {

    private final RestClient restClient;
    private final String token;

    public ForgeTaskTools(
            @Value("${forge.gateway.url}") String gatewayUrl,
            @Value("${forge.gateway.token}") String token) {

        this.restClient = RestClient.create(gatewayUrl);
        this.token = token;
    }

    @McpTool(
        name = "list_tasks",
        description = "List all tasks in Forge",
        annotations = @McpTool.McpAnnotations(
            readOnlyHint = true,
            destructiveHint = false
        )
    )
    public String listTasks() {
        return restClient.get()
                .uri("/tasks")
                .header("Authorization", "Bearer " + token)
                .retrieve()
                .body(String.class);
    }

    @McpTool(
        name = "create_task",
        description = "Create a task in a Forge project"
    )
    public String createTask(
            @McpToolParam(description = "ID of the project", required = true)
            String projectId,

            @McpToolParam(description = "Title of the task", required = true)
            String title,

            @McpToolParam(description = "Task description", required = false)
            String description,

            @McpToolParam(description = "Priority: URGENT, HIGH, MEDIUM or LOW", required = false)
            String priority,

            @McpToolParam(description = "ID of the assigned member", required = false)
            String assigneeId) {

        return restClient.post()
                .uri("/tasks")
                .header("Authorization", "Bearer " + token)
                .body(Map.of(
                    "project_id", projectId,
                    "title", title,
                    "description", description == null ? "" : description,
                    "priority", priority == null ? "MEDIUM" : priority,
                    "assignee_id", assigneeId == null ? "" : assigneeId
                ))
                .retrieve()
                .body(String.class);
    }
}