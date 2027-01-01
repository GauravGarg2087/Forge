package com.forge.mcp.tools;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.ai.mcp.annotation.McpTool;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

class ForgeAgentToolsTest {

    private ForgeTaskTools taskTools;
    private ObjectMapper objectMapper;
    private ForgeAgentTools agents;

    @BeforeEach
    void setUp() {
        taskTools = org.mockito.Mockito.mock(ForgeTaskTools.class);
        objectMapper = JsonMapper.builder().build();
        agents = new ForgeAgentTools(taskTools, objectMapper);
    }

    @Test
    void triageSuggestsCategoryAndUrgencyWithoutMutatingTask() throws Exception {
        when(taskTools.getTask("task-1")).thenReturn(
                "{\"id\":\"task-1\",\"title\":\"Security vulnerability\","
                        + "\"description\":\"A production auth bug\",\"priority\":\"LOW\",\"assignee_id\":\"\"}");

        JsonNode result = objectMapper.readTree(agents.triageTask("task-1"));

        assertEquals("security", result.path("category").asText());
        assertEquals("HIGH", result.path("suggested_priority").asText());
        assertEquals("needs_assignment", result.path("assignment_status").asText());
        assertFalse(result.path("changes_applied").asBoolean());
        verify(taskTools).getTask("task-1");
    }

    @Test
    void standupCountsStatusesAndExcludesCompletedOverdueTasks() throws Exception {
        when(taskTools.listTasks("project-1", null, null)).thenReturn(
                "{\"tasks\":["
                        + "{\"id\":\"1\",\"title\":\"Open\",\"status\":\"TODO\",\"due_date\":\"2020-01-01\"},"
                        + "{\"id\":\"2\",\"title\":\"Done\",\"status\":\"DONE\",\"due_date\":\"2020-01-01\"}]}" );

        JsonNode result = objectMapper.readTree(agents.projectStandup("project-1"));

        assertEquals(2, result.path("total_tasks").asInt());
        assertEquals(1, result.path("overdue_tasks").size());
        assertEquals(1, result.path("status_counts").path("DONE").asInt());
    }

    @Test
    void nudgeToolIsRegisteredAndReturnsSuggestionsWithoutSendingThem() throws Exception {
        when(taskTools.listTasks("project-2", null, null)).thenReturn(
                "{\"tasks\":[{\"id\":\"3\",\"title\":\"Late task\","
                        + "\"status\":\"IN_PROGRESS\",\"due_date\":\"2020-01-01\"}]}" );

        JsonNode result = objectMapper.readTree(agents.nudgeOverdueTasks("project-2"));

        assertEquals(1, result.path("nudges").size());
        assertEquals("Please share a status update or revise the due date.",
                result.path("nudges").get(0).path("suggested_nudge").asText());
        verify(taskTools).listTasks("project-2", null, null);
    }

    @Test
    void allPlannedAgentToolsAreDiscoverableByMcpRegistrationAnnotations() throws Exception {
        assertEquals("triage_task", ForgeAgentTools.class.getMethod("triageTask", String.class)
                .getAnnotation(McpTool.class).name());
        assertEquals("project_standup", ForgeAgentTools.class.getMethod("projectStandup", String.class)
                .getAnnotation(McpTool.class).name());
        assertEquals("nudge_overdue_tasks", ForgeAgentTools.class.getMethod("nudgeOverdueTasks", String.class)
                .getAnnotation(McpTool.class).name());
        assertEquals("review_pull_request", AiReviewTools.class
                .getMethod("reviewPullRequest", String.class, String.class)
                .getAnnotation(McpTool.class).name());
    }
}