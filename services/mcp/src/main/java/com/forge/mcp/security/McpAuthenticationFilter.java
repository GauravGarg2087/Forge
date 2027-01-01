package com.forge.mcp.security;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
public class McpAuthenticationFilter extends OncePerRequestFilter {

    private static final int MIN_ACCESS_TOKEN_LENGTH = 32;
    private final String accessToken;

    public McpAuthenticationFilter(
            @Value("${forge.mcp.access-token:}") String accessToken) {
        this.accessToken = accessToken == null ? "" : accessToken;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith(request.getContextPath() + "/mcp");
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {
        if (accessToken.length() < MIN_ACCESS_TOKEN_LENGTH) {
            response.sendError(HttpServletResponse.SC_SERVICE_UNAVAILABLE,
                    "MCP access token is not configured");
            return;
        }

        String header = request.getHeader("Authorization");
        String supplied = header != null && header.startsWith("Bearer ")
                ? header.substring("Bearer ".length()).trim() : "";
        boolean valid = !supplied.isBlank() && MessageDigest.isEqual(
                accessToken.getBytes(StandardCharsets.UTF_8),
                supplied.getBytes(StandardCharsets.UTF_8));
        if (!valid) {
            response.sendError(HttpServletResponse.SC_UNAUTHORIZED,
                    "Valid bearer token required");
            return;
        }
        filterChain.doFilter(request, response);
    }
}