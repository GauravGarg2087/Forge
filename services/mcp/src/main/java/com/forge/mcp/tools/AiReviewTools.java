package com.forge.mcp.tools;

import tools.jackson.databind.JsonNode;

import org.springframework.ai.mcp.annotation.McpTool;
import org.springframework.ai.mcp.annotation.McpToolParam;
import org.springframework.stereotype.Component;

import com.forge.mcp.ai.AiReviewClient;

@Component
public class AiReviewTools {

    private final AiReviewClient aiReviewClient;

    public AiReviewTools(AiReviewClient aiReviewClient) {
        this.aiReviewClient = aiReviewClient;
    }

    @McpTool(
        name = "review_pull_request",
        description = "Review a pull request diff using AI. Returns a structured code review with summary, overall risk and actionable findings.",
        annotations = @McpTool.McpAnnotations(
            readOnlyHint = true,
            destructiveHint = false
        )
    )
    public String reviewPullRequest(
            @McpToolParam(
                description = "Git diff of the pull request to review",
                required = true
            )
            String diff,

            @McpToolParam(
                description = "Optional context about the pull request, repository or intended changes",
                required = false
            )
            String context) {

        JsonNode review = aiReviewClient.review(diff, context);
        return review.toString();
    }
}
