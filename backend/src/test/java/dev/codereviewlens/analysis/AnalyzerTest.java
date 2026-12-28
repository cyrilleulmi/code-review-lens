package dev.codereviewlens.analysis;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.codereviewlens.diff.PatchParser;
import dev.codereviewlens.model.Model;
import dev.codereviewlens.model.Model.Analysis;
import dev.codereviewlens.model.Model.DiffFile;
import dev.codereviewlens.model.Model.Hunk;
import dev.codereviewlens.model.Model.PullRequestInfo;
import dev.codereviewlens.model.Model.Segment;
import dev.codereviewlens.model.Model.Snapshot;
import org.junit.jupiter.api.Test;

import java.io.InputStream;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AnalyzerTest {

    @Test
    void parsesPatchWithLineNumbersAndKeys() {
        List<Hunk> hunks = PatchParser.parse("@@ -1,3 +1,4 @@ class A\n a\n-b\n+B\n+c\n d");
        assertEquals(1, hunks.size());
        List<Model.DiffLine> lines = hunks.getFirst().lines();
        assertEquals(List.of("ctx", "del", "add", "add", "ctx"), lines.stream().map(Model.DiffLine::type).toList());
        assertEquals(List.of("N1", "O2", "N2", "N3", "N4"), lines.stream().map(Model.DiffLine::key).toList());
    }

    @Test
    void extractsSymbolsIgnoringStringsAndComments() {
        String source = """
                /** Service. */
                export class EventService {
                  private readonly http = inject(HttpClient);

                  // braces in strings must not confuse the matcher: "{"
                  save(event: Event): Observable<Event> {
                    const url = `/api/events/${event.id}`;
                    return this.http.put<Event>(url, event);
                  }
                }

                export const formatTitle = (e: Event) => e.title.trim();
                """;
        List<SymbolExtractor.Symbol> symbols = SymbolExtractor.extract(CodeText.of(source), "event.service.ts");
        SymbolExtractor.Symbol cls = symbols.stream().filter(s -> s.name().equals("EventService")).findFirst().orElseThrow();
        SymbolExtractor.Symbol save = symbols.stream().filter(s -> s.name().equals("save")).findFirst().orElseThrow();
        assertEquals(1, cls.startLine()); // includes the doc comment
        assertEquals(10, cls.endLine());
        assertEquals(5, save.startLine()); // includes the line comment above
        assertEquals(9, save.endLine());
        assertEquals("EventService", save.container());
        assertTrue(symbols.stream().anyMatch(s -> s.name().equals("formatTitle") && s.kind().equals("function")));
    }

    @Test
    void buildsFlowAcrossFilesAndRecognisesQuickWins() throws Exception {
        String component = """
                import { EventService } from './event.service';

                export class EventPage {
                  private readonly events = inject(EventService);

                  submit(form: Form): void {
                    const event = toEvent(form);
                    this.events.saveEvent(event).subscribe();
                  }
                }
                """;
        String service = """
                import { HttpClient } from '@angular/common/http';

                export class EventService {
                  saveEvent(event: Event): Observable<Event> {
                    return this.http.post<Event>('/api/events', event);
                  }
                }
                """;
        Snapshot snapshot = new Snapshot(1, "now", info(), List.of(
                added("src/app/event-page.component.ts", component),
                added("src/app/event.service.ts", service),
                added("src/assets/i18n/de.json", "{\n  \"save\": \"Speichern\"\n}\n")));

        Analysis analysis = new Analyzer(defaultRules()).analyze(snapshot, Map.of(
                "src/app/event-page.component.ts", component,
                "src/app/event.service.ts", service));

        Segment submit = segment(analysis, "EventPage.submit");
        Segment save = segment(analysis, "EventService.saveEvent");
        assertEquals("logic", submit.category());
        assertEquals("Banale REST-Aufrufe", save.group());
        assertEquals("Übersetzungen", analysis.segments().stream()
                .filter(s -> s.path().endsWith("de.json")).findFirst().orElseThrow().group());

        assertEquals(1, analysis.flows().size());
        Model.Flow flow = analysis.flows().getFirst();
        assertEquals(List.of(submit.id(), save.id()), flow.steps().stream().map(Model.FlowStep::segmentId).toList());
        assertEquals(8, flow.edges().getFirst().line()); // the call site
    }

    @Test
    void listsEveryCallSiteOfAnEdgeInLineOrder() throws Exception {
        String service = """
                export class OrderService {
                  submit(order: Order): void {
                    this.validateOrder(order);
                    this.persistOrder(order);
                    this.validateOrder(order);
                  }

                  validateOrder(order: Order): void {
                    if (!order.items.length) throw new Error('empty');
                  }

                  persistOrder(order: Order): void {
                    this.repository.insert(order);
                  }
                }
                """;
        Snapshot snapshot = new Snapshot(1, "now", info(), List.of(added("src/app/order.service.ts", service)));

        Analysis analysis = new Analyzer(defaultRules()).analyze(snapshot, Map.of("src/app/order.service.ts", service));

        Segment submit = segment(analysis, "OrderService.submit");
        Segment validate = segment(analysis, "OrderService.validateOrder");
        Segment persist = segment(analysis, "OrderService.persistOrder");
        Model.Flow flow = analysis.flows().getFirst();
        Model.FlowEdge toValidate = flow.edges().stream()
                .filter(e -> e.from().equals(submit.id()) && e.to().equals(validate.id())).findFirst().orElseThrow();
        Model.FlowEdge toPersist = flow.edges().stream()
                .filter(e -> e.from().equals(submit.id()) && e.to().equals(persist.id())).findFirst().orElseThrow();
        // one edge per caller and callee, with every line that calls it: validate, persist, validate again
        assertEquals(3, toValidate.line());
        assertEquals(List.of(3, 5), toValidate.lines());
        assertEquals(List.of(4), toPersist.lines());
    }

    @Test
    void aCallerNamedLikeItsCalleeDoesNotCallItInItsOwnDeclaration() throws Exception {
        String resource = """
                import { PlayerService } from './player.service';

                export class PlayerResource {
                  update(player: Player): Player {
                    this.audit(player);
                    return this.players.update(player);
                  }

                  audit(player: Player): void {
                    this.log.push(player.id);
                  }
                }
                """;
        String service = """
                export class PlayerService {
                  update(player: Player): Player {
                    player.version++;
                    return player;
                  }
                }
                """;
        Snapshot snapshot = new Snapshot(1, "now", info(), List.of(
                added("src/app/player.resource.ts", resource),
                added("src/app/player.service.ts", service)));

        Analysis analysis = new Analyzer(defaultRules()).analyze(snapshot, Map.of(
                "src/app/player.resource.ts", resource,
                "src/app/player.service.ts", service));

        Segment caller = segment(analysis, "PlayerResource.update");
        Segment callee = segment(analysis, "PlayerService.update");
        Model.FlowEdge delegation = analysis.flows().getFirst().edges().stream()
                .filter(e -> e.from().equals(caller.id()) && e.to().equals(callee.id())).findFirst().orElseThrow();
        // line 6 calls the service, not line 4 where the resource declares its own update()
        assertEquals(6, delegation.line());
        assertEquals(List.of(6), delegation.lines());
    }

    /** One caller in player.resource.ts (given as its class body) and a PlayerService with save/update/archive. */
    private Model.FlowEdge delegation(String body, String callee) throws Exception {
        String resource = "import { PlayerService } from './player.service';\n\nexport class PlayerResource {\n" + body + "}\n";
        String service = """
                export class PlayerService {
                  save(player: Player): Player {
                    player.version++;
                    return player;
                  }

                  update(player: Player): Player {
                    player.version++;
                    return player;
                  }

                  archive(player: Player): Player {
                    player.archived = true;
                    return player;
                  }
                }
                """;
        Snapshot snapshot = new Snapshot(1, "now", info(), List.of(
                added("src/app/player.resource.ts", resource), added("src/app/player.service.ts", service)));
        Analysis analysis = new Analyzer(defaultRules()).analyze(snapshot, Map.of(
                "src/app/player.resource.ts", resource, "src/app/player.service.ts", service));
        Segment target = segment(analysis, "PlayerService." + callee);
        return analysis.flows().stream().flatMap(f -> f.edges().stream())
                .filter(e -> e.to().equals(target.id())).findFirst().orElse(null);
    }

    @Test
    void anArrowFunctionNamedLikeItsCalleeKeepsItsCall() throws Exception {
        // the declaration does not look like a call (`save = (…) =>`): the first `save(` is the real call
        Model.FlowEdge arrow = delegation("""
                  save = (player: Player): Player => {
                    return this.players.save(player);
                  };
                """, "save");
        assertEquals(5, arrow.line());
        assertEquals(List.of(5), arrow.lines());

        Model.FlowEdge oneLine = delegation("""
                  update = (player: Player): Player => this.players.update(player);
                """, "update");
        assertEquals(4, oneLine.line());

        Model.FlowEdge twice = delegation("""
                  save = (player: Player): Player => {
                    this.players.save(player);
                    return this.players.save(player);
                  };
                """, "save");
        assertEquals(List.of(5, 6), twice.lines());

        // a name that needs no call syntax, declared with a colon after it
        Model.FlowEdge typed = delegation("""
                  archive: Handler = async (player: Player) => {
                    return this.players.archive(player);
                  };
                """, "archive");
        assertEquals(5, typed.line());
    }

    @Test
    void anEdgeShowsACallRatherThanAParameterOfTheSameName() throws Exception {
        Model.FlowEdge edge = delegation("""
                  store(update: Player): Player {
                    const checked = this.check(update);
                    return this.players.update(checked);
                  }
                """, "update");
        // line 5 only passes the parameter `update` on; line 6 calls PlayerService.update
        assertEquals(6, edge.line());
        assertEquals(List.of(6), edge.lines());
    }

    @Test
    void aTestTitledLikeTheFunctionItCallsStillReachesIt() throws Exception {
        String code = """
                export function slugify(text: string): string {
                  return text.toLowerCase().replace(/ /g, '-');
                }
                """;
        String spec = """
                import { slugify } from './slugify';

                describe('text', () => {
                  it('slugify', () => {
                    expect(slugify('A b')).toBe('a-b');
                  });
                });
                """;
        Snapshot snapshot = new Snapshot(1, "now", info(), List.of(added("src/app/slugify.ts", code), added("src/app/slugify.spec.ts", spec)));

        Analysis analysis = new Analyzer(defaultRules()).analyze(snapshot, Map.of("src/app/slugify.ts", code, "src/app/slugify.spec.ts", spec));

        Segment function = segment(analysis, "slugify");
        Model.TestInfo test = analysis.tests().getFirst();
        assertEquals(List.of(function.id()), test.covers().stream().map(Model.TestCoverage::segmentId).toList());
        assertEquals(5, test.covers().getFirst().line());
    }

    @Test
    void onlyCallsCountAsFurtherCallSites() throws Exception {
        String service = """
                export class ThreadService {
                  convert(note: Note): Comment {
                    const resolved = this.resolved(note);
                    return this.toComment(note, resolved);
                  }

                  resolved(note: Note): boolean {
                    return note.resolved === true;
                  }

                  toComment(note: Note, state: boolean): Comment {
                    return { id: note.id, state: state || LIMITS.open > 0, max: LIMITS.max };
                  }
                }

                export const LIMITS = { open: 1, max: 9 };
                """;
        Snapshot snapshot = new Snapshot(1, "now", info(), List.of(added("src/app/thread.service.ts", service)));

        Analysis analysis = new Analyzer(defaultRules()).analyze(snapshot, Map.of("src/app/thread.service.ts", service));

        Segment convert = segment(analysis, "ThreadService.convert");
        Segment resolved = segment(analysis, "ThreadService.resolved");
        Segment toComment = segment(analysis, "ThreadService.toComment");
        List<Model.FlowEdge> edges = analysis.flows().stream().flatMap(f -> f.edges().stream()).toList();
        // line 4 only passes the variable `resolved` on: no second call of resolved()
        assertEquals(List.of(3), edges.stream().filter(e -> e.from().equals(convert.id()) && e.to().equals(resolved.id()))
                .findFirst().orElseThrow().lines());
        // a constant is used, not called: one line, however often it is named
        Model.FlowEdge constant = edges.stream().filter(e -> e.from().equals(toComment.id()) && e.via().equals("LIMITS"))
                .findFirst().orElseThrow();
        assertEquals(List.of(constant.line()), constant.lines());
    }

    @Test
    void givesFunctionsTheirSignatureAndTheTypesItNames() throws Exception {
        String service = """
                import { HttpClient } from '@angular/common/http';
                import { PlayerDetail, PlayerUpdate } from './player.model';

                export class PlayerApiService {
                  update(id: string, change: PlayerUpdate): Observable<PlayerDetail> {
                    return this.http.put<PlayerDetail>(`/api/players/${id}`, change);
                  }
                }
                """;
        String model = """
                export interface PlayerDetail {
                  id: string;
                  name: string;
                  jerseyNumber: number | null;
                }

                export interface PlayerUpdate {
                  jerseyNumber: number | null;
                }
                """;
        Snapshot snapshot = new Snapshot(1, "now", info(), List.of(
                added("src/app/players/player-api.service.ts", service),
                added("src/app/players/player.model.ts", model)));

        Analysis analysis = new Analyzer(defaultRules()).analyze(snapshot, Map.of(
                "src/app/players/player-api.service.ts", service,
                "src/app/players/player.model.ts", model));

        Model.Signature signature = segment(analysis, "PlayerApiService.update").signature();
        assertEquals(List.of(new Model.Parameter("id", "string"), new Model.Parameter("change", "PlayerUpdate")), signature.params());
        assertEquals("Observable<PlayerDetail>", signature.returns());
        // the model file is a quick win by its path (no symbols of its own): its types are known all the same
        assertEquals(List.of("src/app/players/player.model.ts#PlayerUpdate", "src/app/players/player.model.ts#PlayerDetail"),
                signature.types());
        assertEquals(List.of("PlayerDetail", "PlayerUpdate"), analysis.types().stream().map(Model.TypeInfo::name).toList());
        Model.TypeInfo detail = analysis.types().getFirst();
        assertEquals("interface", detail.kind());
        assertEquals(List.of("id", "name", "jerseyNumber"), detail.fields().stream().map(Model.TypeField::name).toList());
        assertEquals(0, detail.more());
        // a class has no signature
        assertEquals(null, analysis.segments().stream().filter(s -> "class".equals(s.symbolKind())).map(Segment::signature)
                .filter(x -> x != null).findFirst().orElse(null));
    }

    @Test
    void everyCategoryDescribesItselfAndFlowsKeepTheirOwnView() throws Exception {
        String service = """
                export class EventService {
                  saveEvent(event: Event): Observable<Event> {
                    return this.http.post<Event>('/api/events', event);
                  }
                }
                """;
        Snapshot snapshot = new Snapshot(1, "now", info(), List.of(added("src/app/event.service.ts", service)));
        Analysis analysis = new Analyzer(defaultRules()).analyze(snapshot, Map.of("src/app/event.service.ts", service));
        assertTrue(!analysis.categories().isEmpty());
        for (Model.Category c : analysis.categories()) {
            assertTrue(c.builds() != null && !c.builds().isBlank(), c.id() + " builds");
            assertTrue(c.divides() != null && !c.divides().isBlank(), c.id() + " divides");
            assertEquals(c.id().equals("flows") ? "flow" : c.id().equals("tests") ? "tests" : "groups", c.view(), c.id());
            assertTrue(c.groups().stream().allMatch(g -> g.id().startsWith(c.id() + "/")), c.id() + " group ids");
        }
    }

    @Test
    void extractsTestCases() {
        String spec = """
                import { PlayerService } from './player.service';

                describe('PlayerService', () => {
                  let service: PlayerService;

                  beforeEach(() => {
                    service = new PlayerService();
                  });

                  it('rejects numbers above 99', () => {
                    const check = () => service.validateNumber(100);
                    expect(check).toThrow();
                  });
                });
                """;
        List<SymbolExtractor.Symbol> ts = SymbolExtractor.extract(CodeText.of(spec), "player.service.spec.ts");
        SymbolExtractor.Symbol test = ts.stream().filter(s -> s.kind().equals("test")).findFirst().orElseThrow();
        assertEquals("PlayerService › rejects numbers above 99", test.displayName());
        assertEquals(10, test.startLine());
        assertEquals(13, test.endLine());
        assertTrue(ts.stream().anyMatch(s -> s.kind().equals("setup") && "PlayerService".equals(s.container())));
        assertTrue(ts.stream().noneMatch(s -> s.name().equals("check")), "helpers inside a test case are no units");

        String java = """
                class PlayerResourceTest {
                    @Test
                    @DisplayName("rejects a taken number")
                    void rejectsTakenNumber() {
                        resource.update(1L, request);
                    }

                    private PlayerUpdateRequest request(int number) {
                        return new PlayerUpdateRequest(number);
                    }
                }
                """;
        List<SymbolExtractor.Symbol> js = SymbolExtractor.extract(CodeText.of(java), "PlayerResourceTest.java");
        assertEquals("test", js.stream().filter(s -> s.name().equals("rejectsTakenNumber")).findFirst().orElseThrow().kind());
        assertEquals("method", js.stream().filter(s -> s.name().equals("request")).findFirst().orElseThrow().kind());

        String go = "package config\n\nfunc TestLocalConfigDir(t *testing.T) {\n\tLocalConfigDir()\n}\n";
        assertEquals("test", SymbolExtractor.extract(CodeText.of(go), "config/config_test.go").getFirst().kind());
    }

    @Test
    void linksTestsToCodeAndListsAllPlacesOfSharedCode() throws Exception {
        String service = """
                export class PlayerService {
                  validateNumber(n: number): void {
                    if (n > 99) {
                      throw new Error('too big');
                    }
                    checkRange(n);
                  }

                  updateNumber(n: number): void {
                    this.validateNumber(n);
                    this.store.save(n);
                  }

                  createPlayer(n: number): void {
                    this.validateNumber(n);
                    this.store.add(n);
                  }
                }

                export function checkRange(n: number): void {
                  if (n < 1) {
                    throw new Error('too small');
                  }
                }
                """;
        String spec = """
                import { PlayerService } from './player.service';

                describe('PlayerService', () => {
                  it('rejects numbers above 99', () => {
                    const service = new PlayerService();
                    expect(() => service.updateNumber(100)).toThrow();
                  });
                });
                """;
        Snapshot snapshot = new Snapshot(1, "now", info(), List.of(
                added("src/app/player.service.ts", service),
                added("src/app/player.service.spec.ts", spec)));
        Analysis analysis = new Analyzer(defaultRules()).analyze(snapshot, Map.of(
                "src/app/player.service.ts", service,
                "src/app/player.service.spec.ts", spec));

        Segment validate = segment(analysis, "PlayerService.validateNumber");
        Segment update = segment(analysis, "PlayerService.updateNumber");
        Segment range = segment(analysis, "checkRange");
        Segment test = segment(analysis, "PlayerService › rejects numbers above 99");

        // one flow per entry point; the shared callee is part of both and needs an ok in each
        assertEquals(2, analysis.flows().size());
        assertEquals(List.of("flows/flow-1", "flows/flow-2"), validate.places());
        assertEquals(2, range.places().size());
        assertEquals(1, update.places().size());
        assertEquals(List.of("tests/src/app/player.service.spec.ts"), test.places());

        // tests never become part of a flow, but are linked to what they reach
        assertTrue(analysis.flows().stream().flatMap(f -> f.steps().stream()).noneMatch(s -> s.segmentId().equals(test.id())));
        Model.TestInfo info = analysis.tests().getFirst();
        assertEquals(test.id(), info.segmentId());
        Map<String, Model.TestCoverage> covers = new java.util.HashMap<>();
        info.covers().forEach(c -> covers.put(c.segmentId(), c));
        assertTrue(covers.get(update.id()).direct());
        assertEquals(6, covers.get(update.id()).line());
        assertEquals(update.id(), covers.get(validate.id()).via());
        assertEquals(validate.id(), covers.get(range.id()).via());
        assertEquals("src/app/player.service.ts", info.subjects().getFirst().path());
        assertEquals("name", info.subjects().getFirst().how());
        assertEquals(List.of(test.id()), validate.testedBy());
    }

    @Test
    void recognisesTestFilesByDirectoryAndName() throws Exception {
        Rules rules = defaultRules();
        for (String path : List.of("src/itest/java/app/OrderSteps.java", "backend/src/itest/resources/application.properties",
                "itest/app/OrderSteps.java", "src/it/java/app/OrderSteps.java", "src/intTest/kotlin/app/OrderSteps.kt",
                "src/integrationTest/java/app/OrderSteps.java", "src/integration-test/java/app/OrderSteps.java",
                "src/testFixtures/java/app/Orders.java", "app/OrderTests.java", "app/OrderTest.kt", "app/OrderIT.kt")) {
            Rules.Rule rule = rules.forPath(path);
            assertNotNull(rule, path);
            assertEquals("tests", rule.category(), path);
        }
        for (String path : List.of("src/main/java/app/OrderService.java", "src/main/java/app/test1/Latest.java",
                "src/SpeedTest/index.ts", "src/latest/order.ts", "src/it/labels.ts")) {
            Rules.Rule rule = rules.forPath(path);
            assertTrue(rule == null || !"tests".equals(rule.category()), path);
        }
    }

    @Test
    void keepsIntegrationTestSourceSetsOutOfTheFlows() throws Exception {
        String source = """
                package app;

                public class OrderSteps {
                    public void placeOrder(Order order) {
                        if (order.items().isEmpty()) {
                            throw new IllegalStateException("empty");
                        }
                        awaitOrderStored(order);
                    }

                    private void awaitOrderStored(Order order) {
                        while (!database.contains(order.id())) {
                            clock.tick();
                        }
                    }
                }
                """;
        String main = "src/main/java/app/OrderSteps.java";
        String itest = "src/itest/java/app/OrderSteps.java";

        Analysis asMain = new Analyzer(defaultRules()).analyze(
                new Snapshot(1, "now", info(), List.of(added(main, source))), Map.of(main, source));
        Analysis asTest = new Analyzer(defaultRules()).analyze(
                new Snapshot(1, "now", info(), List.of(added(itest, source))), Map.of(itest, source));

        assertNotEquals(List.of(), asMain.flows()); // the same code is a flow in the main source set
        assertEquals(List.of(), asTest.flows());
        assertEquals("tests", segment(asTest, "OrderSteps.placeOrder").category());
    }

    private static Segment segment(Analysis analysis, String symbol) {
        Segment s = analysis.segments().stream().filter(x -> symbol.equals(x.symbol())).findFirst().orElse(null);
        assertNotNull(s, "segment " + symbol);
        return s;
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
        try (InputStream in = AnalyzerTest.class.getResourceAsStream("/rules/default-rules.json")) {
            return Rules.parse(new ObjectMapper().readTree(in), "test");
        }
    }
}
