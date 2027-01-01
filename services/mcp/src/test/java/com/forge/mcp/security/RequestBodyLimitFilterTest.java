package com.forge.mcp.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.io.IOException;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class RequestBodyLimitFilterTest {

    @Test
    void rejectsOversizedContentLengthForBothBoundedEndpoints() throws Exception {
        RequestBodyLimitFilter filter = new RequestBodyLimitFilter();
        for (String path : new String[]{"/mcp", "/github/webhook"}) {
            MockHttpServletRequest request = new MockHttpServletRequest("POST", path);
            request.setContent(new byte[1_048_577]);
            MockHttpServletResponse response = new MockHttpServletResponse();
            MockFilterChain chain = new MockFilterChain();

            filter.doFilter(request, response, chain);

            assertEquals(413, response.getStatus(), path);
            assertNull(chain.getRequest(), path);
        }
    }

    @Test
    void capsChunkedBodiesWhileStreamingWithoutContentLength() throws Exception {
        RequestBodyLimitFilter filter = new RequestBodyLimitFilter();
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/mcp") {
            @Override
            public long getContentLengthLong() {
                return -1;
            }
        };
        request.setContent(new byte[1_048_577]);
        MockHttpServletResponse response = new MockHttpServletResponse();
        FilterChain readBody = new FilterChain() {
            @Override
            public void doFilter(ServletRequest request, ServletResponse response)
                    throws IOException, ServletException {
                request.getInputStream().readAllBytes();
            }
        };

        filter.doFilter(request, response, readBody);

        assertEquals(413, response.getStatus());
    }
}