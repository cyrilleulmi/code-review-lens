package dev.codereviewlens.analysis;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.codereviewlens.diff.PatchParser;
import dev.codereviewlens.model.Model.Analysis;
import dev.codereviewlens.model.Model.ApiOperation;
import dev.codereviewlens.model.Model.DiffFile;
import dev.codereviewlens.model.Model.PullRequestInfo;
import dev.codereviewlens.model.Model.RepoStructure;
import dev.codereviewlens.model.Model.Segment;
import dev.codereviewlens.model.Model.Snapshot;
import org.junit.jupiter.api.Test;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Frontend -> API through classes generated from an OpenAPI contract, in the forms real projects have: a contract
 * that is not called "openapi", operations without or with an unusual operationId, a base path only the contract
 * knows, hooks and functions instead of service methods, no contract in the repository at all.
 */
class OpenApiClientsTest {

    private static final String SPEC = """
            openapi: 3.0.3
            info:
              title: Players
              version: 1.0.0
            servers:
              - url: https://example.org/api/v1
            paths:
              /players/{playerId}:
                get:
                  responses:
                    '200':
                      description: ok
                put:
                  operationId: update-player
                  responses:
                    '200':
                      description: ok
              /players/{playerId}/photo:
                post:
                  operationId: PlayersController_uploadPhoto
                  responses:
                    '201':
                      description: ok
            """;

    private static final String CONTRACT = "server/src/main/resources/api/players.yaml";

    @Test
    void findsContractsThatAreNotCalledOpenApi() {
        assertTrue(OpenApi.mayBeContract(CONTRACT));
        assertTrue(OpenApi.mayBeContract("api.yaml"));
        assertTrue(OpenApi.mayBeContract("services/players/players-api.yml"));
        assertTrue(OpenApi.mayBeContract("specs/orders.json"));
        assertTrue(OpenApi.mayBeContract("docs/swagger.json"));
        // configuration, deployment and dependencies are never read
        assertFalse(OpenApi.mayBeContract("package.json"));
        assertFalse(OpenApi.mayBeContract("server/src/main/resources/application.yml"));
        assertFalse(OpenApi.mayBeContract("deploy/api/ingress.yaml"));
        assertFalse(OpenApi.mayBeContract(".github/workflows/api.yml"));
        assertFalse(OpenApi.mayBeContract("client/node_modules/x/api/schema.json"));
        assertFalse(OpenApi.mayBeContract("client/src/app/api/players.service.ts"));

        // the content decides
        assertTrue(OpenApi.looksLikeContract(SPEC));
        assertTrue(OpenApi.looksLikeContract("{\n  \"swagger\": \"2.0\",\n  \"paths\": {}\n}"));
        assertFalse(OpenApi.looksLikeContract("apiVersion: networking.k8s.io/v1\nkind: Ingress\nspec:\n  rules:\n    - http:\n        paths:\n"));
        assertFalse(OpenApi.looksLikeContract("openapi: 3.0.3\ninfo:\n  title: only a fragment\n"));

        // named contracts first, then the shallowest paths; at most as many as asked for
        List<String> files = List.of("a/b/c/api/deep.yaml", "api.yaml", "x/y/openapi.yaml", "package.json", "src/Main.java", "specs/orders.json");
        assertEquals(List.of("x/y/openapi.yaml", "api.yaml", "specs/orders.json", "a/b/c/api/deep.yaml"), OpenApi.candidates(files, 10));
        assertEquals(List.of("x/y/openapi.yaml", "api.yaml"), OpenApi.candidates(files, 2));
    }

    @Test
    void namesOperationsWithoutOperationIdLikeTheGenerators() {
        List<ApiOperation> ops = OpenApi.operations(CONTRACT, SPEC);
        assertEquals(List.of("playersPlayerIdGet", "update-player", "PlayersController_uploadPhoto"), ops.stream().map(ApiOperation::operationId).toList());
        assertEquals("GET", ops.getFirst().method());
        assertEquals("/api/v1/players/{}", ops.getFirst().path());
        assertEquals("usersGet", OpenApi.generatedOperationId("/users", "GET"));
        assertEquals("userProfilesIdAvatarPut", OpenApi.generatedOperationId("/user-profiles/{id}/avatar", "put"));
    }

    @Test
    void comparesOperationNamesWithoutCaseAndSeparators() {
        Set<String> ops = Set.of("updateplayer", "getplayer");
        assertEquals("updateplayer", Analyzer.operationKey("update-player"));
        assertEquals("updateplayer", Analyzer.operationKey("UpdatePlayer"));
        assertEquals("updateplayer", Analyzer.clientOperationKey("updatePlayerRaw", ops, Set.of()));
        assertEquals("updateplayer", Analyzer.clientOperationKey("updatePlayer$Response", ops, Set.of()));
        assertEquals("updateplayer", Analyzer.clientOperationKey("updatePlayerWithHttpInfo", ops, Set.of()));
        assertEquals("updateplayer", Analyzer.clientOperationKey("useUpdatePlayerMutation", ops, Set.of()));
        assertEquals("getplayer", Analyzer.clientOperationKey("useGetPlayerQuery", ops, Set.of()));
        assertEquals("getplayer", Analyzer.clientOperationKey("useGetPlayer", ops, Set.of()));
        // an operation that is really called like that keeps its name
        assertEquals("playersquery", Analyzer.clientOperationKey("playersQuery", Set.of("playersquery", "players"), Set.of()));
        assertEquals("somethingelse", Analyzer.clientOperationKey("somethingElse", ops, Set.of()));
    }

    @Test
    void matchesAnEndpointThatLeavesTheBasePathOfTheContractOut() {
        Http.Call call = new Http.Call("PUT", "{}/api/v1/players/{}", 1);
        assertFalse(Http.matches(call, new Http.Endpoint("PUT", "/players/{}")));
        assertTrue(Http.matchesWithoutBase(call, new Http.Endpoint("PUT", "/players/{}")));
        assertTrue(Http.matchesWithoutBase(call, new Http.Endpoint("PUT", "/v1/players/{}")));
        assertFalse(Http.matchesWithoutBase(call, new Http.Endpoint("GET", "/players/{}")), "other method");
        assertFalse(Http.matchesWithoutBase(call, new Http.Endpoint("PUT", "/teams/{}")), "other resource");
        assertFalse(Http.matchesWithoutBase(call, new Http.Endpoint("PUT", "/{}")), "no literal segment");
        assertFalse(Http.matchesWithoutBase(call, new Http.Endpoint("PUT", "/players/me")), "a parameter only stands for a parameter");
        // what the call has in front must be a base path: no parameters
        assertFalse(Http.matchesWithoutBase(new Http.Call("GET", "{}/teams/{}/players", 1), new Http.Endpoint("GET", "/players")));
    }

    private static final String COMPONENT = """
            import { Component, inject } from '@angular/core';
            import { PlayersService } from '@acme/players-client';

            @Component({ selector: 'app-player-page', template: '' })
            export class PlayerPageComponent {
              private readonly playersService = inject(PlayersService);

              save(playerId: string, value: number): void {
                this.playersService.updatePlayer(playerId, { jerseyNumber: value }).subscribe();
              }

              upload(playerId: string, file: Blob): void {
                this.playersService.playersControllerUploadPhoto(playerId, file).subscribe();
              }
            }
            """;

    /** A Spring controller with its own annotations and without the base path of the contract. */
    private static final String ANNOTATED_CONTROLLER = """
            package ch.example.app.api;

            @RestController
            @RequestMapping("/players")
            public class PlayerController {

                @PutMapping("/{playerId}")
                public ResponseEntity<PlayerDto> update(@PathVariable String playerId, @RequestBody PlayerUpdateDto update) {
                    return ResponseEntity.ok(service.change(playerId, update));
                }
            }
            """;

    /** The delegate of a generated controller: no annotations, the method names are those of the operations. */
    private static final String DELEGATE = """
            package ch.example.app.api;

            @Service
            public class PhotoDelegate implements PlayersApiDelegate {

                @Override
                public ResponseEntity<Void> playersControllerUploadPhoto(String playerId, MultipartFile file) {
                    photos.store(playerId, file);
                    return ResponseEntity.status(201).build();
                }
            }
            """;

    @Test
    void linksAClientCallToAnnotatedAndGeneratedEndpointsThroughTheContract() throws Exception {
        Map<String, String> files = new LinkedHashMap<>();
        files.put("client/src/app/players/player-page.component.ts", COMPONENT);
        files.put("server/src/main/java/ch/example/app/api/PlayerController.java", ANNOTATED_CONTROLLER);
        files.put("server/src/main/java/ch/example/app/api/PhotoDelegate.java", DELEGATE);
        Analysis a = analyze(files, OpenApi.operations(CONTRACT, SPEC));

        Segment save = segment(a, "PlayerPageComponent.save");
        Segment upload = segment(a, "PlayerPageComponent.upload");
        // operationId "update-player" is updatePlayer() in the client; the endpoint has no /api/v1
        assertEquals(List.of("http:PUT /players/{} (update-player)"), edges(a, save, segment(a, "PlayerController.update")));
        // operationId "PlayersController_uploadPhoto" is playersControllerUploadPhoto() on both sides
        assertEquals(List.of("http:POST /api/v1/players/{}/photo (PlayersController_uploadPhoto)"),
                edges(a, upload, segment(a, "PhotoDelegate.playersControllerUploadPhoto")));
    }

    @Test
    void linksHooksAndFunctionsOfAGeneratedClient() throws Exception {
        String hooks = """
                import { useUpdatePlayerMutation } from '../store/playersApi';
                import { playersPlayerIdGet } from '../client';

                export function PlayerForm({ playerId }: { playerId: string }) {
                  const [updatePlayer] = useUpdatePlayerMutation();
                  return <form onSubmit={() => updatePlayer({ playerId, jerseyNumber: 7 })} />;
                }

                export async function loadPlayer(playerId: string) {
                  return playersPlayerIdGet({ playerId });
                }
                """;
        String controller = """
                package ch.example.app.api;

                @RestController
                public class PlayersController implements PlayersApi {

                    @Override
                    public ResponseEntity<PlayerDto> updatePlayer(String playerId, PlayerUpdateDto update) {
                        return ResponseEntity.ok(service.change(playerId, update));
                    }

                    @Override
                    public ResponseEntity<PlayerDto> playersPlayerIdGet(String playerId) {
                        return ResponseEntity.ok(service.find(playerId));
                    }
                }
                """;
        Map<String, String> files = new LinkedHashMap<>();
        files.put("web/src/components/PlayerForm.tsx", hooks);
        files.put("server/src/main/java/ch/example/app/api/PlayersController.java", controller);
        Analysis a = analyze(files, OpenApi.operations(CONTRACT, SPEC));

        assertEquals(List.of("http:PUT /api/v1/players/{} (update-player)"),
                edges(a, segment(a, "PlayerForm"), segment(a, "PlayersController.updatePlayer")));
        // an operation without operationId: both generators call it playersPlayerIdGet
        assertEquals(List.of("http:GET /api/v1/players/{} (playersPlayerIdGet)"),
                edges(a, segment(a, "loadPlayer"), segment(a, "PlayersController.playersPlayerIdGet")));
    }

    @Test
    void linksByNameWithoutAContractWhenTheReceiverIsAnApiClient() throws Exception {
        String controller = """
                package ch.example.app.api;

                @RestController
                public class PlayersController extends PlayersApiController {

                    @Override
                    public ResponseEntity<PlayerDto> updatePlayer(String playerId, PlayerUpdateDto update) {
                        return ResponseEntity.ok(service.change(playerId, update));
                    }
                }
                """;
        Map<String, String> files = new LinkedHashMap<>();
        // the import says nothing (a package of its own), the receiver does: this.playersService
        files.put("client/src/app/players/player-page.component.ts", COMPONENT);
        files.put("server/src/main/java/ch/example/app/api/PlayersController.java", controller);
        Analysis a = analyze(files, List.of());
        assertEquals(List.of("http:updatePlayer()"), edges(a, segment(a, "PlayerPageComponent.save"), segment(a, "PlayersController.updatePlayer")));
    }

    // ------------------------------------------------------------------ helpers

    private static Analysis analyze(Map<String, String> files, List<ApiOperation> operations) throws Exception {
        List<DiffFile> diff = new ArrayList<>();
        files.forEach((path, content) -> diff.add(added(path, content)));
        RepoStructure structure = new RepoStructure(List.of(), false, operations.isEmpty() ? List.of() : List.of(CONTRACT), operations, List.of());
        return new Analyzer(defaultRules()).analyze(new Snapshot(1, "now", info(), diff), files, structure);
    }

    /** kind:via of the edges from one segment to another, over all flows. */
    private static List<String> edges(Analysis a, Segment from, Segment to) {
        return a.flows().stream().flatMap(f -> f.edges().stream())
                .filter(e -> e.from().equals(from.id()) && e.to().equals(to.id()))
                .map(e -> e.kind() + ":" + e.via()).distinct().toList();
    }

    private static Segment segment(Analysis a, String symbol) {
        return a.segments().stream().filter(s -> symbol.equals(s.symbol())).findFirst()
                .orElseThrow(() -> new AssertionError(symbol + " not in " + a.segments().stream().map(Segment::symbol).toList()));
    }

    private static DiffFile added(String path, String content) {
        String[] lines = content.split("\n", -1);
        int n = content.endsWith("\n") ? lines.length - 1 : lines.length;
        StringBuilder patch = new StringBuilder("@@ -0,0 +1," + n + " @@\n");
        for (int i = 0; i < n; i++) {
            patch.append('+').append(lines[i]).append('\n');
        }
        return new DiffFile(path, null, "added", n, 0, Languages.of(path), false, PatchParser.parse(patch.toString()));
    }

    private static PullRequestInfo info() {
        return new PullRequestInfo("github", "o", "r", 1, "t", "", "me", "", false, "open", "main", "feature",
                "base", "head", "", "", 0, 0, 0, null);
    }

    private static Rules defaultRules() throws Exception {
        try (InputStream in = OpenApiClientsTest.class.getResourceAsStream("/rules/default-rules.json")) {
            return Rules.parse(new ObjectMapper().readTree(in), "test");
        }
    }
}
