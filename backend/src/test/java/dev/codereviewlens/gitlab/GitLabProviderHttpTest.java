package dev.codereviewlens.gitlab;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import dev.codereviewlens.github.GitHubProvider;
import com.fasterxml.jackson.databind.JsonNode;
import dev.codereviewlens.model.Model.Comment;
import dev.codereviewlens.model.Model.DiffFile;
import dev.codereviewlens.model.Model.DiffLine;
import dev.codereviewlens.model.Model.Hunk;
import dev.codereviewlens.model.Model.NewComment;
import dev.codereviewlens.model.Model.PullRequestInfo;
import dev.codereviewlens.model.Model.Connection;
import dev.codereviewlens.model.Model.ConnectionRequest;
import dev.codereviewlens.model.Model.MergeOptions;
import dev.codereviewlens.model.Model.PrStatus;
import dev.codereviewlens.model.Model.PrRef;
import dev.codereviewlens.model.Model.SavedConnection;
import dev.codereviewlens.model.Model.Snapshot;
import dev.codereviewlens.provider.ProviderException;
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
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

/** The GitLab provider against a local HTTP server that answers like GitLab. */
class GitLabProviderHttpTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final PrRef MR = new PrRef("gitlab", "acme", "shop", 7);
    private static final Snapshot SNAPSHOT_FOR_COMMENTS = new Snapshot(1, "", new PullRequestInfo("gitlab", "acme", "shop", 7,
            "", "", "", "", false, "open", "main", "f", "base1", "head1", "", "", 0, 0, 0, null), List.of());

    private HttpServer server;
    private final List<HttpExchange> requests = new CopyOnWriteArrayList<>();
    /** request bodies, in the order of requests */
    private final List<String> bodies = new CopyOnWriteArrayList<>();
    /** the merge request as GitLab returns it */
    private final ObjectNode mr = MAPPER.createObjectNode().put("iid", 7).put("title", "Shop").put("state", "opened");
    private final ObjectNode approvals = MAPPER.createObjectNode();
    /** status GitLab answers a merge with */
    private int mergeAnswer = 200;
    /** number of changed files of the merge request */
    private int diffs = 1;
    /** scr.gitlab.cookie */
    private String cookie;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            bodies.add(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            requests.add(exchange);
            boolean merge = exchange.getRequestURI().getRawPath().endsWith("/merge");
            respond(exchange, merge ? mergeAnswer : 200, "application/json",
                    merge && mergeAnswer != 200 ? "{\"message\":\"405 Method Not Allowed\"}" : body(exchange));
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void loadsMergeRequestDiffsInPagesOfThirty() {
        diffs = 65;

        Snapshot snapshot = provider().fetchSnapshot(MR);

        assertEquals(65, snapshot.files().size());
        assertEquals("f65.txt", snapshot.files().get(64).path());
        assertEquals(List.of("per_page=30&page=1", "per_page=30&page=2", "per_page=30&page=3"), diffQueries());
    }

    @Test
    void stopsAfterTheFirstPageThatIsNotFull() {
        diffs = 30;

        assertEquals(30, provider().fetchSnapshot(MR).files().size());
        assertEquals(List.of("per_page=30&page=1", "per_page=30&page=2"), diffQueries());
    }

    @Test
    void sendsTheConfiguredCookieWithTheToken() {
        cookie = "Cookie: sso-session=abc; sso-csrf=def";

        provider().fetchSnapshot(MR);

        assertEquals(2, requests.size()); // the merge request and one page of diffs
        for (HttpExchange r : requests) {
            assertEquals("sso-session=abc; sso-csrf=def", r.getRequestHeaders().getFirst("Cookie"));
            assertEquals("glpat-test", r.getRequestHeaders().getFirst("PRIVATE-TOKEN"));
        }
    }

    @Test
    void sendsNoCookieHeaderWithoutACookie() {
        provider().fetchSnapshot(MR);

        assertNull(requests.get(0).getRequestHeaders().getFirst("Cookie"));
    }

    @Test
    void replacesTheCookieWhileRunning() {
        cookie = "sso-session=expired";
        GitLabProvider gitlab = provider();
        assertEquals(Optional.of(true), gitlab.cookieSet());

        gitlab.setCookie("sso-session=fresh");
        gitlab.fetchSnapshot(MR);
        assertEquals("sso-session=fresh", requests.get(0).getRequestHeaders().getFirst("Cookie"));

        gitlab.setCookie(" ");
        gitlab.fetchSnapshot(MR);
        assertNull(requests.get(2).getRequestHeaders().getFirst("Cookie"));
        assertEquals(Optional.of(false), gitlab.cookieSet());
    }

    @Test
    void offersTheCookieOnlyWhereAProxyCanBe() {
        GitLabProvider gitlabCom = new GitLabProvider();
        gitlabCom.mapper = MAPPER;
        gitlabCom.baseUrl = "https://gitlab.com/";
        gitlabCom.configuredToken = Optional.of("glpat-test");
        gitlabCom.init();

        assertEquals(Optional.empty(), gitlabCom.cookieSet());
        assertEquals(Optional.of(false), provider().cookieSet()); // self-managed
        assertEquals(Optional.empty(), new GitHubProvider().cookieSet());
    }

    @Test
    void readsACookieAsItIsCopiedFromTheBrowser() {
        assertEquals("a=1; b=2", GitLabProvider.cookieValue("  a=1; b=2 \n"));
        assertEquals("a=1; b=2", GitLabProvider.cookieValue("cookie:a=1; b=2"));
        assertEquals("a=1; b=2", GitLabProvider.cookieValue("Cookie: a=1; b=2"));
        assertNull(GitLabProvider.cookieValue(" "));
        assertNull(GitLabProvider.cookieValue(null));
        ProviderException e = assertThrows(ProviderException.class, () -> GitLabProvider.cookieValue("a=1\r\nX-Injected: 1"));
        assertEquals(400, e.status());
    }

    @Test
    void theConfigPageConnectsAGitLabWhileRunning() {
        GitLabProvider gitlab = new GitLabProvider(); // nothing configured at start: gitlab.com
        gitlab.mapper = MAPPER;
        gitlab.baseUrl = "https://gitlab.com";
        gitlab.configuredToken = Optional.empty();
        gitlab.init();

        gitlab.configure(new ConnectionRequest(url() + "/api/v4", "glpat-page", "Cookie: sso=page", true));
        gitlab.fetchSnapshot(MR);

        assertEquals(url(), gitlab.host());
        assertTrue(gitlab.hasCredentials());
        assertEquals(Optional.of(true), gitlab.cookieSet());
        assertEquals("/api/v4/projects/acme%2Fshop/merge_requests/7", requests.get(0).getRequestURI().getRawPath());
        for (HttpExchange r : requests) {
            assertEquals("glpat-page", r.getRequestHeaders().getFirst("PRIVATE-TOKEN"));
            assertEquals("sso=page", r.getRequestHeaders().getFirst("Cookie"));
        }
        assertEquals(new SavedConnection(url(), "glpat-page", "sso=page"), gitlab.savedConnection());
        assertEquals(Optional.of(MR), gitlab.parseUrl(url() + "/acme/shop/-/merge_requests/7"));
    }

    @Test
    void savedValuesApplyOnTopOfTheStartupConfiguration() {
        cookie = "sso=startup";
        GitLabProvider gitlab = provider();

        gitlab.loadConnection(new SavedConnection(null, "glpat-saved", null));
        gitlab.fetchSnapshot(MR);

        assertEquals("glpat-saved", requests.get(0).getRequestHeaders().getFirst("PRIVATE-TOKEN"));
        assertEquals("sso=startup", requests.get(0).getRequestHeaders().getFirst("Cookie"));

        gitlab.resetConnection();
        gitlab.fetchSnapshot(MR);
        assertEquals("glpat-test", requests.get(2).getRequestHeaders().getFirst("PRIVATE-TOKEN"));
        assertEquals(SavedConnection.NONE, gitlab.savedConnection());
    }

    @Test
    void testsAConnectionWithoutUsingIt() {
        GitLabProvider gitlab = provider();

        gitlab.testConnection(new ConnectionRequest(null, "glpat-other", "sso=try", true));
        gitlab.fetchSnapshot(MR);

        assertEquals("/api/v4/user", requests.get(0).getRequestURI().getRawPath());
        assertEquals("glpat-other", requests.get(0).getRequestHeaders().getFirst("PRIVATE-TOKEN"));
        assertEquals("sso=try", requests.get(0).getRequestHeaders().getFirst("Cookie"));
        assertEquals("glpat-test", requests.get(1).getRequestHeaders().getFirst("PRIVATE-TOKEN"));
        assertNull(requests.get(1).getRequestHeaders().getFirst("Cookie"));
        assertEquals(SavedConnection.NONE, gitlab.savedConnection());
    }

    @Test
    void testingAConnectionReportsWhyItFails() {
        ProviderException e = assertThrows(ProviderException.class,
                () -> provider().testConnection(new ConnectionRequest("http://127.0.0.1:1", "glpat-x", null, null)));
        assertEquals(502, e.status());
        assertTrue(e.getMessage().startsWith("GitLab nicht erreichbar"), e.getMessage());

        // another host: the token of the startup configuration is not sent there
        ProviderException noToken = assertThrows(ProviderException.class,
                () -> provider().testConnection(new ConnectionRequest("http://127.0.0.1:1", null, null, null)));
        assertEquals(401, noToken.status());
    }

    @Test
    void showsWhereTheValuesComeFromButNeverTheSecrets() throws Exception {
        cookie = "sso=startup";
        GitLabProvider gitlab = provider();
        gitlab.configure(new ConnectionRequest(null, "glpat-page", null, null));

        Connection c = gitlab.connection(null).orElseThrow();

        assertEquals(url(), c.url());
        assertEquals("startup", c.urlSource());
        assertTrue(c.token());
        assertEquals("saved", c.tokenSource());
        assertEquals(Boolean.TRUE, c.cookie());
        assertEquals("startup", c.cookieSource());
        assertTrue(c.saved());
        String json = MAPPER.writeValueAsString(c);
        assertFalse(json.contains("glpat-"), json);
        assertFalse(json.contains("sso="), json);
    }

    @Test
    void readsWhetherAThreadIsResolved() {
        List<Comment> comments = provider().comments(MR);

        assertEquals(List.of("open", "open", "done", "plain"), comments.stream().map(Comment::body).toList());
        Comment root = comments.get(0);
        assertEquals("t-open", root.thread());
        assertEquals(Boolean.FALSE, root.resolved());
        assertEquals("N12", root.key());
        // a reply carries the thread and its state too
        assertEquals("t-open", comments.get(1).thread());
        assertEquals(Boolean.FALSE, comments.get(1).resolved());
        assertEquals(root.id(), comments.get(1).inReplyTo());
        assertEquals(Boolean.TRUE, comments.get(2).resolved());
        // a plain comment cannot be resolved
        assertEquals("t-plain", comments.get(3).thread());
        assertNull(comments.get(3).resolved());
    }

    @Test
    void readsTheFirstLineOfACommentOnSeveralLines() {
        List<Comment> comments = provider().comments(MR);

        assertNull(comments.get(0).startLine());
        assertEquals("N20", comments.get(2).key());
        assertEquals(17, comments.get(2).startLine());
        assertEquals("N17", comments.get(2).startKey());
    }

    @Test
    void postsACommentOnSeveralLinesWithItsLineRange() throws Exception {
        // old 10..12, new 10..13: ctx 10, del O11, add N11, add N12, ctx O12/N13
        Hunk hunk = new Hunk(0, "@@", 10, 3, 10, 4, List.of(
                new DiffLine("ctx", 10, 10, null, "a"), new DiffLine("del", 11, null, "O11", "b"),
                new DiffLine("add", null, 11, "N11", "c"), new DiffLine("add", null, 12, "N12", "d"),
                new DiffLine("ctx", 12, 13, null, "e")));
        Snapshot snapshot = new Snapshot(1, "", new PullRequestInfo("gitlab", "acme", "shop", 7, "", "", "", "", false,
                "open", "main", "f", "base1", "head1", "", "", 0, 0, 0, "start1"),
                List.of(new DiffFile("src/a.ts", null, "modified", 2, 1, "ts", false, List.of(hunk))));

        provider().postComment(MR, snapshot, new NewComment("src/a.ts", 12, "RIGHT", "two lines", null, null, 12,
                11, "LEFT", 11, null));

        JsonNode position = MAPPER.readTree(bodies.get(0)).path("position");
        assertEquals(12, position.path("new_line").asInt());
        JsonNode start = position.path("line_range").path("start");
        JsonNode end = position.path("line_range").path("end");
        String file = java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-1")
                .digest("src/a.ts".getBytes(StandardCharsets.UTF_8)));
        assertEquals(file + "_11_11", start.path("line_code").asText());
        assertEquals("old", start.path("type").asText());
        assertEquals(11, start.path("old_line").asInt());
        assertFalse(start.has("new_line"));
        // the second added line stands in front of old line 12
        assertEquals(file + "_12_12", end.path("line_code").asText());
        assertEquals("new", end.path("type").asText());
        assertEquals(12, end.path("new_line").asInt());
    }

    @Test
    void aCommentOnOneLineHasNoLineRange() throws Exception {
        provider().postComment(MR, SNAPSHOT_FOR_COMMENTS, new NewComment("f1.txt", 3, "RIGHT", "one", null, null, 3,
                null, null, null, null));

        assertFalse(MAPPER.readTree(bodies.get(0)).path("position").has("line_range"));
    }

    @Test
    void readsTheHeadOfTheMergeRequest() {
        mr.putObject("diff_refs").put("head_sha", "head2");

        assertEquals(Optional.of("head2"), provider().headSha(MR));
    }

    @Test
    void publishesDraftsOneAfterTheOther() {
        List<Integer> posted = new java.util.ArrayList<>();

        provider().publish(MR, SNAPSHOT_FOR_COMMENTS, List.of(
                new NewComment(null, null, null, "first", null, null, null, null, null, null, null),
                new NewComment(null, null, null, "second", null, null, null, null, null, null, null)), posted::add);

        assertEquals(List.of(0, 1), posted);
        assertEquals(List.of("POST /notes", "POST /notes"), calls());
    }

    @Test
    void resolvesAndReopensAThread() {
        GitLabProvider gitlab = provider();

        gitlab.resolveThread(MR, "t-open", true);
        gitlab.resolveThread(MR, "t-done", false);

        assertEquals(List.of("PUT /api/v4/projects/acme%2Fshop/merge_requests/7/discussions/t-open?resolved=true",
                "PUT /api/v4/projects/acme%2Fshop/merge_requests/7/discussions/t-done?resolved=false"),
                requests.stream().map(r -> r.getRequestMethod() + " " + r.getRequestURI()).toList());
        assertEquals("glpat-test", requests.get(0).getRequestHeaders().getFirst("PRIVATE-TOKEN"));
    }

    @Test
    void onlyGitLabResolvesThreads() {
        ProviderException e = assertThrows(ProviderException.class, () -> new GitHubProvider().resolveThread(MR, "t", true));

        assertEquals(400, e.status());
        assertEquals("GitHub kann hier keine Threads auflösen", e.getMessage());
    }

    @Test
    void readsApprovalsAndWhetherItCanBeMerged() {
        mr.put("detailed_merge_status", "discussions_not_resolved").put("squash", true).put("force_remove_source_branch", true);
        mr.putObject("diff_refs").put("head_sha", "abc1234");
        mr.putObject("user").put("can_merge", true);
        mr.putObject("head_pipeline").put("status", "success");
        approvals.put("approvals_left", 1).put("user_has_approved", false).put("user_can_approve", true)
                .putArray("approved_by").addObject().putObject("user").put("username", "ben");

        PrStatus status = provider().status(MR).orElseThrow();

        assertEquals(new PrStatus("open", false, "abc1234", List.of("ben"), false, true, 1, true, false,
                "Es sind noch Threads offen", true, true, "success"), status);
    }

    @Test
    void aMergeableMergeRequestHasNoBlocker() {
        mr.put("detailed_merge_status", "mergeable");
        approvals.put("user_has_approved", true).put("user_can_approve", false);

        PrStatus status = provider().status(MR).orElseThrow();

        assertTrue(status.mergeable());
        assertNull(status.blocker());
        assertTrue(status.approvedByMe());
        assertTrue(status.canApprove(), "who has approved can revoke");
        assertFalse(status.canMerge());
        assertNull(status.pipeline());
    }

    @Test
    void aMergedMergeRequestIsNeitherMergeableNorBlocked() {
        mr.put("state", "merged").put("detailed_merge_status", "not_open");

        PrStatus status = provider().status(MR).orElseThrow();

        assertEquals("merged", status.state());
        assertFalse(status.mergeable());
        assertNull(status.blocker());
    }

    @Test
    void saysWhyAMergeRequestCannotBeMerged() {
        assertEquals("Es gibt Merge-Konflikte", blocker("detailed_merge_status", "conflict"));
        assertEquals("Der Merge Request ist ein Entwurf", blocker("detailed_merge_status", "draft_status"));
        assertEquals("Die Pipeline läuft noch", blocker("detailed_merge_status", "ci_still_running"));
        assertEquals("Es fehlen Genehmigungen", blocker("detailed_merge_status", "not_approved"));
        assertEquals("Lässt sich nicht mergen (GitLab: something_new)", blocker("detailed_merge_status", "something_new"));
        // before GitLab 15.6 there is only merge_status
        assertNull(blocker("merge_status", "can_be_merged"));
        assertEquals("Lässt sich nicht mergen (GitLab: cannot_be_merged)", blocker("merge_status", "cannot_be_merged"));
    }

    private static String blocker(String field, String value) {
        return GitLabProvider.mergeBlocker(MAPPER.createObjectNode().put(field, value));
    }

    @Test
    void approvesTheReviewedHeadAndRevokes() throws IOException {
        GitLabProvider gitlab = provider();

        gitlab.approve(MR, "abc1234", true);
        gitlab.approve(MR, null, false);

        assertEquals(List.of("POST /approve", "POST /unapprove"), calls());
        assertEquals("abc1234", MAPPER.readTree(bodies.get(0)).path("sha").asText());
    }

    @Test
    void mergesTheReviewedHead() throws IOException {
        provider().merge(MR, "abc1234", new MergeOptions(true, false));

        assertEquals(List.of("PUT /merge"), calls());
        assertEquals(MAPPER.readTree("{\"sha\":\"abc1234\",\"squash\":true,\"should_remove_source_branch\":false}"),
                MAPPER.readTree(bodies.get(0)));
    }

    @Test
    void mergesAsTheMergeRequestIsSetWithoutOptions() throws IOException {
        provider().merge(MR, "abc1234", new MergeOptions(null, null));

        assertEquals(MAPPER.readTree("{\"sha\":\"abc1234\"}"), MAPPER.readTree(bodies.get(0)));
    }

    @Test
    void saysWhyGitLabRefusesAMerge() {
        mergeAnswer = 405;
        mr.put("detailed_merge_status", "ci_must_pass");

        ProviderException e = assertThrows(ProviderException.class, () -> provider().merge(MR, "abc1234", null));

        assertEquals(409, e.status());
        assertEquals("GitLab lehnt den Merge ab (405): Die Pipeline muss erfolgreich sein", e.getMessage());
    }

    @Test
    void onlyGitLabApprovesAndMerges() {
        GitHubProvider github = new GitHubProvider();

        assertEquals(Optional.empty(), github.status(MR));
        assertEquals("GitHub kann hier nicht genehmigen",
                assertThrows(ProviderException.class, () -> github.approve(MR, "abc1234", true)).getMessage());
        assertEquals("GitHub kann hier nicht mergen",
                assertThrows(ProviderException.class, () -> github.merge(MR, "abc1234", null)).getMessage());
    }

    // ---------------------------------------------------------------- helpers

    private GitLabProvider provider() {
        GitLabProvider gitlab = new GitLabProvider();
        gitlab.mapper = MAPPER;
        gitlab.baseUrl = url();
        gitlab.configuredToken = Optional.of("glpat-test");
        gitlab.configuredCookie = Optional.ofNullable(cookie);
        gitlab.init();
        return gitlab;
    }

    private String url() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private List<String> diffQueries() {
        return requests.stream().filter(r -> r.getRequestURI().getRawPath().endsWith("/diffs"))
                .map(r -> r.getRequestURI().getRawQuery()).toList();
    }

    private String body(HttpExchange exchange) {
        String path = exchange.getRequestURI().getRawPath();
        if (path.endsWith("/diffs")) {
            return diffPage(exchange.getRequestURI().getRawQuery()).toString();
        }
        if (path.endsWith("/discussions")) {
            return exchange.getRequestMethod().equals("POST") ? discussions().get(0).toString() : discussions().toString();
        }
        return path.endsWith("/approvals") ? approvals.toString() : mr.toString();
    }

    private List<String> calls() {
        return requests.stream().map(r -> r.getRequestMethod() + " " + r.getRequestURI().getRawPath()
                .replace("/api/v4/projects/acme%2Fshop/merge_requests/7", "")).toList();
    }

    /** One page of the diff list, sized by the per_page and page parameters like GitLab does. */
    private ArrayNode diffPage(String query) {
        int perPage = Integer.parseInt(query.replaceAll(".*per_page=(\\d+).*", "$1"));
        int page = Integer.parseInt(query.replaceAll(".*[?&]?page=(\\d+)$", "$1"));
        ArrayNode result = MAPPER.createArrayNode();
        for (int i = (page - 1) * perPage + 1; i <= Math.min(diffs, page * perPage); i++) {
            result.addObject().put("old_path", "f" + i + ".txt").put("new_path", "f" + i + ".txt")
                    .put("diff", "@@ -1 +1 @@\n-a\n+b\n");
        }
        return result;
    }

    /** An open thread with a reply, a resolved thread and a plain comment. */
    private static ArrayNode discussions() {
        ArrayNode result = MAPPER.createArrayNode();
        ArrayNode open = result.addObject().put("id", "t-open").putArray("notes");
        note(open, 1, "open", "2026-11-19T10:00:00Z").put("resolvable", true).put("resolved", false)
                .putObject("position").put("position_type", "text").put("new_path", "f1.txt").put("new_line", 12);
        note(open, 2, "open", "2026-11-19T10:01:00Z").put("resolvable", true).put("resolved", false);
        ArrayNode done = result.addObject().put("id", "t-done").putArray("notes");
        note(done, 3, "done", "2026-11-19T10:02:00Z").put("resolvable", true).put("resolved", true)
                .putObject("position").put("position_type", "text").put("new_path", "f1.txt").put("new_line", 20)
                .putObject("line_range").putObject("start").put("type", "new").put("new_line", 17);
        ArrayNode plain = result.addObject().put("id", "t-plain").put("individual_note", true).putArray("notes");
        note(plain, 4, "plain", "2026-11-19T10:03:00Z").put("resolvable", false);
        return result;
    }

    private static ObjectNode note(ArrayNode notes, long id, String body, String createdAt) {
        ObjectNode note = notes.addObject().put("id", id).put("body", body).put("created_at", createdAt);
        note.putObject("author").put("username", "anna");
        return note;
    }

    private static void respond(HttpExchange exchange, int status, String contentType, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", contentType);
        exchange.sendResponseHeaders(status, bytes.length);
        try (exchange) {
            exchange.getResponseBody().write(bytes);
        }
    }
}
