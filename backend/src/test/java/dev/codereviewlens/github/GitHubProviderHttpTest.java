package dev.codereviewlens.github;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import dev.codereviewlens.model.Model.Comment;
import dev.codereviewlens.model.Model.NewComment;
import dev.codereviewlens.model.Model.PrRef;
import dev.codereviewlens.model.Model.PullRequestInfo;
import dev.codereviewlens.model.Model.Snapshot;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;

/** Comments of the GitHub provider against a local HTTP server that answers like GitHub (Enterprise). */
class GitHubProviderHttpTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final PrRef PR = new PrRef("github", "acme", "shop", 7);
    private static final Snapshot SNAPSHOT = new Snapshot(1, "2026-12-01T10:00:00Z",
            new PullRequestInfo("github", "acme", "shop", 7, "Shop", "", "anna", "", false, "open", "main", "feature",
                    "base1", "head1", "", "", 0, 0, 0, null), List.of());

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
    void publishesNewInlineCommentsAsOneReview() throws IOException {
        List<NewComment> drafts = List.of(
                new NewComment(null, null, null, "reply", 5L, null, null, null, null, null, null),
                new NewComment("a.ts", 14, "RIGHT", "lines", null, null, 14, 11, "RIGHT", null, 11),
                new NewComment(null, null, null, "general", null, null, null, null, null, null, null),
                new NewComment("a.ts", 3, "LEFT", "old line", null, 3, null, null, null, null, null));
        List<Integer> posted = new ArrayList<>();

        provider().publish(PR, SNAPSHOT, drafts, posted::add);

        assertEquals(List.of("POST /pulls/7/comments/5/replies", "POST /issues/7/comments", "POST /pulls/7/reviews"), calls);
        assertEquals(List.of(0, 2, 1, 3), posted);
        JsonNode review = MAPPER.readTree(bodies.get(2));
        assertEquals("COMMENT", review.path("event").asText());
        assertEquals("head1", review.path("commit_id").asText());
        JsonNode lines = review.path("comments").get(0);
        assertEquals(14, lines.path("line").asInt());
        assertEquals(11, lines.path("start_line").asInt());
        assertEquals("RIGHT", lines.path("start_side").asText());
        JsonNode single = review.path("comments").get(1);
        assertEquals("LEFT", single.path("side").asText());
        assertFalse(single.has("start_line"));
    }

    @Test
    void postsACommentOnSeveralLinesWithItsFirstLine() throws IOException {
        provider().postComment(PR, SNAPSHOT, new NewComment("a.ts", 14, "RIGHT", "lines", null, null, 14, 11, "RIGHT", null, 11));

        JsonNode body = MAPPER.readTree(bodies.get(0));
        assertEquals(11, body.path("start_line").asInt());
        assertEquals(14, body.path("line").asInt());
    }

    @Test
    void readsTheFirstLineOfACommentOnSeveralLines() {
        List<Comment> comments = provider().comments(PR);

        assertEquals("N14", comments.get(0).key());
        assertEquals(11, comments.get(0).startLine());
        assertEquals("N11", comments.get(0).startKey());
        assertNull(comments.get(1).startLine());
    }

    @Test
    void readsTheHeadOfThePullRequest() {
        assertEquals(Optional.of("head2"), provider().headSha(PR));
    }

    private String answer(String method, String path) {
        if (method.equals("GET") && path.equals("/pulls/7")) {
            return "{\"head\":{\"sha\":\"head2\"}}";
        }
        if (method.equals("GET") && path.equals("/pulls/7/comments")) {
            return "[{\"id\":1,\"path\":\"a.ts\",\"line\":14,\"side\":\"RIGHT\",\"start_line\":11,\"start_side\":\"RIGHT\","
                    + "\"body\":\"x\",\"created_at\":\"2026-12-01T10:00:00Z\",\"user\":{\"login\":\"anna\"}},"
                    + "{\"id\":2,\"path\":\"a.ts\",\"line\":3,\"side\":\"LEFT\",\"start_line\":null,"
                    + "\"body\":\"y\",\"created_at\":\"2026-12-01T10:01:00Z\",\"user\":{\"login\":\"anna\"}}]";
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
