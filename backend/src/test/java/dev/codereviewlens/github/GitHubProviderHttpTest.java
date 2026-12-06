package dev.codereviewlens.github;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import dev.codereviewlens.model.Model.PrRef;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** The GitHub provider against a local HTTP server that answers like GitHub (Enterprise). */
class GitHubProviderHttpTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final PrRef PR = new PrRef("github", "acme", "shop", 7);
    private HttpServer server;
    /** method, path and body of each request */
    private final List<String> calls = new CopyOnWriteArrayList<>();
    private final List<String> bodies = new CopyOnWriteArrayList<>();

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            String path = exchange.getRequestURI().getRawPath().replace("/api/v3/repos/acme/shop", "");
            calls.add(exchange.getRequestMethod() + " " + path);
            bodies.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            respond(exchange, answer(exchange.getRequestMethod(), path));
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void readsTheHeadOfThePullRequest() {
        assertEquals(Optional.of("head2"), provider().headSha(PR));
    }

    private String answer(String method, String path) {
        if (method.equals("GET") && path.equals("/pulls/7")) {
            return "{\"head\":{\"sha\":\"head2\"}}";
        }
        if (method.equals("GET")) {
            return "[]";
        }
        return "{\"id\":9,\"body\":\"ok\",\"created_at\":\"2026-12-01T10:00:00Z\",\"user\":{\"login\":\"anna\"}}";
    }

    private GitHubProvider provider() {
        GitHubProvider github = new GitHubProvider();
        github.mapper = MAPPER;
        github.apiUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/api/v3";
        github.configuredToken = Optional.of("ghp-test");
        github.init();
        return github;
    }

    private static void respond(HttpExchange exchange, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(200, bytes.length);
        try (exchange) {
            exchange.getResponseBody().write(bytes);
        }
    }
}
