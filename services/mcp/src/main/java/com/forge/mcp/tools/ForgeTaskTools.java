package com.forge.mcp.tools;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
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
    private final String workspaceId;

    public ForgeTaskTools(
            @Value("${forge.gateway.url}") String gatewayUrl,
            @Value("${forge.gateway.token}") String token,
            @Value("${forge.gateway.workspace-id:}") String workspaceId) {

        this.token = token;
        this.workspaceId = workspaceId == null ? "" : workspaceId.trim();
        RestClient.Builder builder = RestClient.builder().baseUrl(gatewayUrl);
        if (!this.workspaceId.isBlank()) builder.defaultHeader("X-Workspace-ID", this.workspaceId);
        this.restClient = builder.build();
    }

    private RestClient.RequestHeadersSpec<?> authenticatedGet(String path) {
        var request = restClient.get().uri(path).header("Authorization", "Bearer " + token);
        if (!workspaceId.isBlank()) request.header("X-Workspace-ID", workspaceId);
        return request;
    }

    @McpTool(name = "list_projects", description = "List projects in Forge",
        annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public String listProjects() {
        return authenticatedGet("/projects").retrieve().body(String.class);
    }

    @McpTool(name = "list_tasks", description = "List Forge tasks, optionally filtered by project, status, or assignee",
        annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public String listTasks(
            @McpToolParam(description = "Project ID filter", required = false) String projectId,
            @McpToolParam(description = "Status filter", required = false) String status,
            @McpToolParam(description = "Assignee member ID filter", required = false) String assigneeMemberId) {
        StringBuilder path = new StringBuilder("/tasks?");
        appendQuery(path, "project_id", projectId);
        appendQuery(path, "status", status);
        appendQuery(path, "assignee_id", assigneeMemberId);
        return authenticatedGet(path.toString()).retrieve().body(String.class);
    }

    @McpTool(name = "my_tasks", description = "List Forge tasks assigned to a member",
        annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public String myTasks(
            @McpToolParam(description = "Member ID", required = true) String memberId,
            @McpToolParam(description = "Status filter", required = false) String status) {
        StringBuilder path = new StringBuilder("/tasks?");
        appendQuery(path, "assignee_id", memberId);
        appendQuery(path, "status", status);
        return authenticatedGet(path.toString()).retrieve().body(String.class);
    }

    @McpTool(name = "get_task", description = "Get one Forge task by ID",
        annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public String getTask(@McpToolParam(description = "Task ID", required = true) String taskId) {
        return authenticatedGet("/tasks/" + encodePath(taskId)).retrieve().body(String.class);
    }

    @McpTool(name = "search_tasks", description = "Search Forge task keys, titles and descriptions",
        annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public String searchTasks(
            @McpToolParam(description = "Text to search for", required = true) String query,
            @McpToolParam(description = "Project ID filter", required = false) String projectId) {
        StringBuilder path = new StringBuilder("/tasks?");
        appendQuery(path, "query", query);
        appendQuery(path, "project_id", projectId);
        return authenticatedGet(path.toString()).retrieve().body(String.class);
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
            String assigneeId,

            @McpToolParam(description = "Due date in YYYY-MM-DD format", required = false)
            String dueDate) {

        Map<String, Object> body = new HashMap<>();
        body.put("project_id", projectId);
        body.put("title", title);
        body.put("description", description == null ? "" : description);
        body.put("priority", priority == null ? "MEDIUM" : priority);
        body.put("assignee_id", assigneeId == null ? "" : assigneeId);
        body.put("due_date", dueDate == null ? "" : dueDate);

        return restClient.post()
                .uri("/tasks")
                .header("Authorization", "Bearer " + token)
                .body(body)
                .retrieve()
                .body(String.class);
    }

    @McpTool(name = "update_task", description = "Update task fields in Forge")
    public String updateTask(
            @McpToolParam(description = "Task ID", required = true) String taskId,
            @McpToolParam(description = "New status", required = false) String status,
            @McpToolParam(description = "New priority", required = false) String priority,
            @McpToolParam(description = "New title", required = false) String title,
            @McpToolParam(description = "New description", required = false) String description,
            @McpToolParam(description = "New assignee member ID", required = false) String assigneeId,
            @McpToolParam(description = "New due date YYYY-MM-DD, or empty to clear", required = false) String dueDate) {
        Map<String, Object> body = new HashMap<>();
        if (status != null) body.put("status", status);
        if (priority != null) body.put("priority", priority);
        if (title != null) body.put("title", title);
        if (description != null) body.put("description", description);
        if (assigneeId != null) body.put("assignee_id", assigneeId);
        if (dueDate != null) body.put("due_date", dueDate);
        if (body.isEmpty()) throw new IllegalArgumentException("At least one task field is required");

        return restClient.patch().uri("/tasks/{taskId}", taskId)
                .header("Authorization", "Bearer " + token).body(body)
                .retrieve().body(String.class);
    }

    @McpTool(name = "assign_task", description = "Assign a Forge task to a member")
    public String assignTask(
            @McpToolParam(description = "Task ID", required = true) String taskId,
            @McpToolParam(description = "Member ID; empty to unassign", required = true) String memberId) {
        return updateTask(taskId, null, null, null, null, memberId, null);
    }

    @McpTool(name = "add_comment", description = "Add a comment to a Forge task")
    public String addComment(
            @McpToolParam(description = "Task ID", required = true) String taskId,
            @McpToolParam(description = "Comment text", required = true) String content) {
        return restClient.post().uri("/tasks/{taskId}/comments", taskId)
                .header("Authorization", "Bearer " + token)
                .body(Map.of("content", content, "visibility", "PUBLIC"))
                .retrieve().body(String.class);
    }

    @McpTool(name = "handoff_task", description = "Transfer task responsibility to another member")
    public String handoffTask(
            @McpToolParam(description = "Task ID", required = true) String taskId,
            @McpToolParam(description = "Member ID receiving the task", required = true) String toMemberId,
            @McpToolParam(description = "Handoff note", required = false) String message) {
        Map<String, Object> body = new HashMap<>();
        body.put("assigned_to", toMemberId);
        body.put("note", message == null ? "" : message);
        return restClient.post().uri("/tasks/{taskId}/handoff", taskId)
                .header("Authorization", "Bearer " + token).body(body)
                .retrieve().body(String.class);
    }

    private static void appendQuery(StringBuilder path, String key, String value) {
        if (value == null || value.isBlank()) return;
        if (path.charAt(path.length() - 1) != '?') path.append('&');
        path.append(key).append('=').append(URLEncoder.encode(value, StandardCharsets.UTF_8));
    }

    private static String encodePath(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }
}