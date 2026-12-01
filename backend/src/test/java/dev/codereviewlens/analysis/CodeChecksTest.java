package dev.codereviewlens.analysis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.codereviewlens.model.Model.CodeFinding;
import org.junit.jupiter.api.Test;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Code-Befunde: magic strings and numbers, leftover markers, debug output - found and not found, per rules. */
class CodeChecksTest {

    private static final Rules RULES = rules(null);

    private static Rules rules(java.util.function.Consumer<ObjectNode> change) {
        try (InputStream in = CodeChecksTest.class.getResourceAsStream("/rules/default-rules.json")) {
            JsonNode root = new ObjectMapper().readTree(new String(in.readAllBytes(), StandardCharsets.UTF_8));
            if (change != null) {
                change.accept((ObjectNode) root);
            }
            return Rules.parse(root, "test");
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** Every line of the source is an added line. */
    private static List<CodeFinding> check(Rules rules, String path, String source) {
        CodeText text = CodeText.of(source);
        List<CodeChecks.Line> lines = new ArrayList<>();
        for (int i = 0; i < text.lines.size(); i++) {
            lines.add(new CodeChecks.Line("s1", path, i + 1, text.lines.get(i), text.code.get(i), text.visible.get(i)));
        }
        return new CodeChecks(rules).check(lines);
    }

    private static List<String> found(String kind, String path, String source) {
        return check(RULES, path, source).stream().filter(f -> f.kind().equals(kind))
                .map(f -> f.line() + ":" + f.value()).toList();
    }

    @Test
    void findsStringsThatAreCompared() {
        String java = """
                class Orders {
                    boolean open(Order o) {
                        if (o.getStatus().equals("OPEN")) return true;
                        if ("PENDING".equals(o.getStatus())) return true;
                        switch (o.kind()) {
                            case "express": return fast(o);
                        }
                        return o.channel() == "web" || o.channel() != "partner";
                    }
                }
                """;
        assertEquals(List.of("3:OPEN", "4:PENDING", "6:express", "8:web", "8:partner"), found(CodeChecks.MAGIC_STRING, "Orders.java", java));
        CodeFinding first = check(RULES, "Orders.java", java).stream().filter(f -> f.kind().equals(CodeChecks.MAGIC_STRING)).findFirst().orElseThrow();
        assertEquals("s1", first.segmentId());
        assertEquals("N3", first.key());
        assertEquals(CodeChecks.COMPARED, first.reason());
        assertEquals("if (o.getStatus().equals(\"OPEN\")) return true;", first.code());
    }

    @Test
    void findsAStringWrittenAgainAndAgainOnce() {
        String ts = """
                function a(x: Item) { x.state = 'archived'; }
                function b(x: Item) { send(x, 'archived'); }
                function c(x: Item) { return { ...x, state: 'archived', other: 'once' }; }
                """;
        List<CodeFinding> f = check(RULES, "items.ts", ts).stream().filter(x -> x.kind().equals(CodeChecks.MAGIC_STRING)).toList();
        assertEquals(1, f.size());
        assertEquals("archived", f.getFirst().value());
        assertEquals(1, f.getFirst().line());
        assertEquals(3, f.getFirst().count());
        assertEquals(CodeChecks.REPEATED, f.getFirst().reason());
        // twice is not often enough
        assertEquals(List.of(), found(CodeChecks.MAGIC_STRING, "items.ts", "const a = f('twice');\nconst b = g('twice');\n"));
    }

    @Test
    void leavesNamedTranslatedLoggedAndAnnotatedStringsAlone() {
        String java = """
                import static org.example.Status.OPEN;
                class Orders {
                    private static final String OPEN = "OPEN";
                    @GetMapping("/orders")
                    List<Order> list(@RequestParam("state") String state) {
                        log.info("state == {}", state);
                        if (state.equals(OPEN)) throw new IllegalStateException("state == open");
                        if (state.equals("")) return List.of();
                        return repo.find(state.charAt(0) == 'x');
                    }
                }
                """;
        assertEquals(List.of(), found(CodeChecks.MAGIC_STRING, "Orders.java", java));
        String ts = """
                import { t } from './i18n';
                export const MODES = ['split', 'unified'];
                const label = t('split') === t('unified');
                // if (mode === 'legacy') {}
                const url = `${base}/split/${id}` === other;
                const same = typeof x === 'string' || y === 'true';
                const classes = { 'is-open': open, 'is-open-wide': wide };
                const nl = a + "\\n" + b + "\\n" + c + "\\n";
                """;
        assertEquals(List.of(), found(CodeChecks.MAGIC_STRING, "view.js", ts));
    }

    @Test
    void trustsTheCompilerWithComparedStringsInTypedLanguages() {
        // a union type checks `kind === 'http'`; written again and again it is still worth a name
        String ts = """
                if (e.kind === 'http') { a(); }
                switch (mode) { case 'split': b(); }
                const x = v === 'unified' ? f('unified') : g('unified');
                """;
        List<CodeFinding> f = check(RULES, "view.ts", ts).stream().filter(x -> x.kind().equals(CodeChecks.MAGIC_STRING)).toList();
        assertEquals(List.of("3:unified"), f.stream().map(x -> x.line() + ":" + x.value()).toList());
        assertEquals(CodeChecks.REPEATED, f.getFirst().reason());
        assertEquals(List.of("1:http", "2:split", "3:unified"), found(CodeChecks.MAGIC_STRING, "view.js", ts));
    }

    @Test
    void findsNumbersUsedInExpressions() {
        String java = """
                class Limits {
                    private static final int MAX = 50;
                    int retries = 3;
                    boolean tooMany(int n) {
                        if (n > 42) return true;
                        Thread.sleep(2500);
                        return n * 60 > limit(0, 1) + 0x1F || n == -7;
                    }
                }
                """;
        assertEquals(List.of("5:42", "6:2500", "7:60", "7:0x1F", "7:-7"), found(CodeChecks.MAGIC_NUMBER, "Limits.java", java));
    }

    @Test
    void leavesNamedAndAllowedNumbersAlone() {
        String ts = """
                export const LIMITS = { ok: 400, warn: 1000 };
                const timeout = 5000;
                let retries = 3, x = list[0], y = list.length - 1;
                const options = {
                  delay: 250,
                  size: 12
                };
                const half = total / 2 * 100;
                const name2 = v1 + 'px 15';
                @Size(max = 50) name: string;
                """;
        assertEquals(List.of(), found(CodeChecks.MAGIC_NUMBER, "limits.ts", ts));
        // a ternary and a case are expressions, not properties
        assertEquals(List.of("1:7", "1:9", "2:404"), found(CodeChecks.MAGIC_NUMBER, "a.ts", "const n = big ? 7 : 9;\ncase 404:\n"));
    }

    @Test
    void findsMarkersInCommentsOnly() {
        String java = """
                class A {
                    // TODO: handle the empty list
                    void a() { todo("TODO"); } /* FIXME later */
                    String todoList = "XXX";
                    // nothing to do here
                }
                """;
        assertEquals(List.of("2:TODO", "3:FIXME"), found(CodeChecks.TODO, "A.java", java));
    }

    @Test
    void findsDebugOutput() {
        String ts = """
                console.log('value', value);
                console.error('failed', e);
                debugger;
                // console.log('gone');
                const text = "console.log('x')";
                """;
        assertEquals(List.of("1:console.log", "3:debugger"), found(CodeChecks.DEBUG_OUTPUT, "a.ts", ts));
        String java = """
                System.out.println(order);
                e.printStackTrace();
                logger.debug("order {}", order);
                """;
        assertEquals(List.of("1:System.out.println", "2:.printStackTrace()"), found(CodeChecks.DEBUG_OUTPUT, "A.java", java));
    }

    @Test
    void followsTheRulesFile() {
        String ts = "if (mode === 'legacy') { wait(42); } // TODO\nconsole.log(mode);\n";
        assertEquals(4, check(RULES, "a.js", ts).size());
        // switched off
        assertEquals(List.of(), check(rules(r -> ((ObjectNode) r.get("codeChecks")).put("enabled", false)), "a.js", ts));
        // own allowed numbers and markers; missing keys keep the built-in value
        Rules own = rules(r -> {
            ObjectNode c = r.putObject("codeChecks");
            c.putArray("numberAllowed").add("42");
            c.putArray("todo").add("\\bLATER\\b");
        });
        List<CodeFinding> f = check(own, "a.js", ts);
        assertEquals(List.of(CodeChecks.MAGIC_STRING, CodeChecks.DEBUG_OUTPUT), f.stream().map(CodeFinding::kind).toList());
        assertTrue(own.codeChecks.isCode("src/app/a.ts"));
        assertTrue(!own.codeChecks.isCode("src/app/i18n.en.ts"));
    }
}
