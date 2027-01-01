package com.forge.mcp.tools;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.stereotype.Component;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Component
public class ForgeAgentTools {

    private final ForgeTaskTools taskTools;
    private final ObjectMapper objectMapper;

    public ForgeAgentTools(ForgeTaskTools taskTools, ObjectMapper objectMapper) {
        this.taskTools = taskTools;
        this.objectMapper = objectMapper;
    }

    @McpTool(
            name = "triage_task",
            description = "Analyze a task and suggest a category, priority, and whether it needs assignment. Does not change the task.",
            annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public String triageTask(
            @McpToolParam(description = "Task ID", required = true) String taskId) {
        JsonNode task = parse(taskTools.getTask(taskId));
        String text = (task.path("title").asText("") + " "
                + task.path("description").asText("")).toLowerCase(Locale.ROOT);
        String category = categoryFor(text);
        String priority = priorityFor(text, task.path("priority").asText("MEDIUM"));
        String assignee = task.path("assignee_id").asText("");
        Map<String, Object> result = new HashMap<>();
        result.put("task_id", task.path("id").asText(taskId));
        result.put("category", category);
        result.put("suggested_priority", priority);
        result.put("assignment_status", assignee.isBlank() ? "needs_assignment" : "assigned");
        result.put("reason", reasonFor(category, priority));
        result.put("changes_applied", false);
        return write(result);
    }

    @McpTool(
            name = "project_standup",
            description = "Summarize task progress for a project, including status counts and overdue work.",
            annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public String projectStandup(
            @McpToolParam(description = "Project ID", required = true) String projectId) {
        JsonNode tasks = taskList(projectId);
        Map<String, Integer> statusCounts = new HashMap<>();
        List<Map<String, String>> overdue = new ArrayList<>();
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        for (JsonNode task : tasks) {
            String status = task.path("status").asText("UNKNOWN");
            statusCounts.merge(status, 1, Integer::sum);
            if (isOverdue(task.path("due_date").asText(""), status, today)) {
                overdue.add(taskSummary(task));
            }
        }
        return write(Map.of(
                "project_id", projectId,
                "total_tasks", tasks.size(),
                "status_counts", statusCounts,
                "overdue_tasks", overdue));
    }

    @McpTool(
            name = "nudge_overdue_tasks",
            description = "Find overdue, unfinished tasks in a project and prepare follow-up nudges without sending messages or changing tasks.",
            annotations = @McpTool.McpAnnotations(readOnlyHint = true, destructiveHint = false))
    public String nudgeOverdueTasks(
            @McpToolParam(description = "Project ID", required = true) String projectId) {
        JsonNode tasks = taskList(projectId);
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        List<Map<String, String>> nudges = new ArrayList<>();
        for (JsonNode task : tasks) {
            String status = task.path("status").asText("UNKNOWN");
            if (isOverdue(task.path("due_date").asText(""), status, today)) {
                Map<String, String> nudge = taskSummary(task);
                nudge.put("suggested_nudge", "Please share a status update or revise the due date.");
                nudges.add(nudge);
            }
        }
        return write(Map.of("project_id", projectId, "nudges", nudges));
    }

    private JsonNode taskList(String projectId) {
        JsonNode result = parse(taskTools.listTasks(projectId, null, null));
        JsonNode tasks = result.path("tasks");
        if (!tasks.isArray()) throw new IllegalStateException("Gateway returned an invalid task list");
        return tasks;
    }

    private static boolean isOverdue(String dueDate, String status, LocalDate today) {
        if (dueDate.isBlank() || Set.of("DONE", "CANCELLED", "COMPLETED")
                .contains(status.toUpperCase(Locale.ROOT))) return false;
        try {
            return LocalDate.parse(dueDate).isBefore(today);
        } catch (RuntimeException exception) {
            return false;
        }
    }

    private static Map<String, String> taskSummary(JsonNode task) {
        Map<String, String> summary = new HashMap<>();
        summary.put("task_id", task.path("id").asText(""));
        summary.put("task_key", task.path("task_key").asText(""));
        summary.put("title", task.path("title").asText(""));
        summary.put("status", task.path("status").asText(""));
        summary.put("due_date", task.path("due_date").asText(""));
        summary.put("assignee_id", task.path("assignee_id").asText(""));
        return summary;
    }

    private static String categoryFor(String text) {
        if (containsAny(text, "security", "vulnerability", "permission", "auth")) return "security";
        if (containsAny(text, "bug", "defect", "crash", "error", "broken")) return "bug";
        if (containsAny(text, "documentation", "docs", "readme")) return "documentation";
        if (containsAny(text, "performance", "latency", "slow", "optimize")) return "performance";
        if (containsAny(text, "feature", "implement", "support", "add ")) return "feature";
        return "general";
    }

    private static String priorityFor(String text, String current) {
        if (containsAny(text, "data loss", "production outage", "critical security")) return "URGENT";
        if (containsAny(text, "security", "vulnerability", "crash", "blocking")) return "HIGH";
        String normalized = current.toUpperCase(Locale.ROOT);
        return Set.of("URGENT", "HIGH", "MEDIUM", "LOW").contains(normalized) ? normalized : "MEDIUM";
    }

    private static String reasonFor(String category, String priority) {
        return "Suggested from task title and description keywords (" + category
                + "); priority " + priority + " retains the current value unless urgent-risk terms are present.";
    }

    private static boolean containsAny(String text, String... words) {
        for (String word : words) if (text.contains(word)) return true;
        return false;
    }

    private JsonNode parse(String json) {
        try {
            JsonNode result = objectMapper.readTree(json);
            if (result == null || !result.isObject()) throw new IllegalStateException("Gateway returned invalid JSON");
            return result;
        } catch (JacksonException exception) {
            throw new IllegalStateException("Gateway returned invalid JSON", exception);
        }
    }

    private String write(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JacksonException exception) {
            throw new IllegalStateException("Could not serialize agent result", exception);
        }
    }
}