package dev.codereviewlens.analysis;

import dev.codereviewlens.model.Model.CodeFinding;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Code-Befunde: what the added lines of source code say about themselves, without knowing the program - a string
 * that is compared or written again and again instead of having a name (magic string), a number in an expression
 * (magic number), a TODO/FIXME left in a comment, output meant for debugging. Pattern-based (rules section
 * "codeChecks", see {@link Rules.CodeCheckRules}); the fitness functions of the UI count the findings.
 *
 * Only added lines are looked at: what was there before is not the pull request's doing.
 */
public final class CodeChecks {

    public static final String MAGIC_STRING = "magic-string";
    public static final String MAGIC_NUMBER = "magic-number";
    public static final String TODO = "todo";
    public static final String DEBUG_OUTPUT = "debug-output";

    /** reason of a magic string */
    public static final String COMPARED = "compared";
    public static final String REPEATED = "repeated";

    /**
     * An added line: number (1-based, new file), the line as written, its code-only copy (strings and comments
     * blanked) and its visible copy (comments blanked), see {@link CodeText}.
     */
    public record Line(String segmentId, String path, int number, String raw, String code, String visible) {
    }

    /** A number literal: decimal, with digit separators, a fraction, an exponent and a type suffix, or hexadecimal. */
    private static final Pattern NUMBER = Pattern.compile(
            "(?<![\\w$.])(?:0[xX][0-9a-fA-F_]+|\\d[\\d_]*(?:\\.\\d[\\d_]*)?(?:[eE][-+]?\\d+)?)[fFdDlLnNuUmM]?(?![\\w$]|\\.\\d)");
    private static final int MAX_VALUE = 80;

    private final Rules.CodeCheckRules rules;

    public CodeChecks(Rules rules) {
        this.rules = rules.codeChecks;
    }

    public boolean enabled() {
        return rules.enabled();
    }

    /** May the lines of this file be checked (by its path; tests are left out by the caller)? */
    public boolean isCode(String path) {
        return rules.isCode(path);
    }

    private record Literal(Line line, String value, boolean compared) {
    }

    /** The findings of the added lines, by path and line. */
    public List<CodeFinding> check(List<Line> lines) {
        if (!rules.enabled()) {
            return List.of();
        }
        List<CodeFinding> result = new ArrayList<>();
        List<Literal> literals = new ArrayList<>();
        for (Line l : lines) {
            comments(l, result);
            debugOutput(l, result);
            if (ignoredLine(l)) {
                continue;
            }
            literals.addAll(strings(l));
            numbers(l, result);
        }
        magicStrings(literals, result);
        result.sort(Comparator.comparing(CodeFinding::path).thenComparing(CodeFinding::line).thenComparing(CodeFinding::kind));
        return result;
    }

    private boolean ignoredLine(Line l) {
        return rules.ignoreLines().stream().anyMatch(p -> p.matcher(l.visible()).find());
    }

    private boolean ignoredBefore(String before) {
        return rules.ignoreBefore().stream().anyMatch(p -> p.matcher(before).find());
    }

    // ------------------------------------------------------------------ strings

    /** The string literals of a line that open and close on it and are no template with an expression. */
    private List<Literal> strings(Line l) {
        List<Literal> result = new ArrayList<>();
        String code = l.code();
        int i = 0;
        while (i < code.length()) {
            char c = code.charAt(i);
            if (c != '"' && c != '\'' && c != '`') {
                i++;
                continue;
            }
            int end = code.indexOf(c, i + 1);
            if (end < 0 || end >= l.visible().length()) {
                break; // a string that goes on in the next line (text block, template)
            }
            String value = l.visible().substring(i + 1, end);
            String before = code.substring(0, i);
            String after = code.substring(end + 1);
            // in the code-only copy the content of a string is blank: anything else is an expression of a template
            boolean plain = code.substring(i + 1, end).isBlank() && !(c == '\'' && value.length() == 1 && isJvm(l.path()));
            // `'key': value` names an entry; `a ? 'x' : 'y'` does not
            boolean key = after.stripLeading().startsWith(":") && !before.contains("?") && !before.matches(".*\\bcase\\s*$");
            if (plain && !key && value.length() >= rules.stringMinLength() && !ignoredValue(value) && !ignoredBefore(before)) {
                boolean compared = !rules.stringTypedLanguages().contains(Languages.of(l.path()))
                        && (rules.stringComparedBefore().stream().anyMatch(p -> p.matcher(before).find())
                        || rules.stringComparedAfter().stream().anyMatch(p -> p.matcher(after).find()));
                result.add(new Literal(l, value, compared));
            }
            i = end + 1;
        }
        return result;
    }

    /** A single-quoted character of Java, Kotlin, C# or Go is no string. */
    private static boolean isJvm(String path) {
        return path.endsWith(".java") || path.endsWith(".kt") || path.endsWith(".cs") || path.endsWith(".go");
    }

    private boolean ignoredValue(String value) {
        return rules.stringIgnore().stream().anyMatch(p -> p.matcher(value).matches());
    }

    /**
     * Compared literals are findings where they stand; a literal written often enough is one finding at its first
     * place, with the number of places. A literal that is both is listed once per comparison.
     */
    private void magicStrings(List<Literal> literals, List<CodeFinding> out) {
        Map<String, List<Literal>> byValue = new LinkedHashMap<>();
        literals.forEach(l -> byValue.computeIfAbsent(l.value(), k -> new ArrayList<>()).add(l));
        for (List<Literal> same : byValue.values()) {
            int count = same.size();
            boolean any = false;
            for (Literal l : same) {
                if (l.compared()) {
                    out.add(finding(MAGIC_STRING, l.line(), l.value(), count, COMPARED));
                    any = true;
                }
            }
            if (!any && rules.stringRepeated() > 0 && count >= rules.stringRepeated()) {
                out.add(finding(MAGIC_STRING, same.getFirst().line(), same.getFirst().value(), count, REPEATED));
            }
        }
    }

    // ------------------------------------------------------------------ numbers

    /**
     * A number is magic where it takes part in an expression: compared, calculated with, passed as an argument,
     * returned. A number that only initialises a variable, field or property (`int max = 50;`, `timeout: 5000,`)
     * carries the name of what it initialises.
     */
    private void numbers(Line l, List<CodeFinding> out) {
        String code = l.code();
        Matcher m = NUMBER.matcher(code);
        while (m.find()) {
            String before = code.substring(0, m.start()).stripTrailing();
            String after = code.substring(m.end()).stripLeading();
            boolean negative = before.endsWith("-") && !before.matches(".*[\\w)\\]]\\s*-$");
            String value = (negative ? "-" : "") + m.group().replace("_", "");
            if (negative) {
                before = before.substring(0, before.length() - 1).stripTrailing();
            }
            if (rules.numberAllowed().contains(value) || rules.numberAllowed().contains(value.replaceAll("[fFdDlLnNuUmM]$", ""))
                    || named(before, after) || ignoredBefore(code.substring(0, m.start()))) {
                continue;
            }
            out.add(finding(MAGIC_NUMBER, l, value, 1, null));
        }
    }

    /** The number is all there is on the right of an assignment or of a property. */
    private static boolean named(String before, String after) {
        boolean ends = after.isEmpty() || after.startsWith(";") || after.startsWith(",") || after.startsWith("}");
        if (!ends) {
            return false;
        }
        boolean assigned = before.endsWith("=") && !before.matches(".*[=!<>+\\-*/%&|^]=$");
        boolean property = before.matches(".*[\\w$'\"\\]]\\s*:$") && !before.contains("?") && !before.matches("^\\s*(case|default)\\b.*");
        return assigned || property;
    }

    // ------------------------------------------------------------------ comments and debug output

    private void comments(Line l, List<CodeFinding> out) {
        String comment = comment(l);
        if (comment.isBlank()) {
            return;
        }
        for (Pattern p : rules.todo()) {
            Matcher m = p.matcher(comment);
            if (m.find()) {
                out.add(finding(TODO, l, m.group(), 1, null));
                return;
            }
        }
    }

    /** What the visible copy blanked: the comment of the line. */
    private static String comment(Line l) {
        StringBuilder sb = new StringBuilder();
        String raw = l.raw();
        String visible = l.visible();
        for (int i = 0; i < raw.length(); i++) {
            boolean blanked = i >= visible.length() || (visible.charAt(i) == ' ' && raw.charAt(i) != ' ');
            sb.append(blanked ? raw.charAt(i) : ' ');
        }
        return sb.toString();
    }

    private void debugOutput(Line l, List<CodeFinding> out) {
        for (Pattern p : rules.debugOutput()) {
            Matcher m = p.matcher(l.code());
            if (m.find()) {
                out.add(finding(DEBUG_OUTPUT, l, m.group().replaceAll("[\\s(;]+$", "").replaceAll("\\s+", ""), 1, null));
                return;
            }
        }
    }

    private static CodeFinding finding(String kind, Line l, String value, int count, String reason) {
        String shown = value.length() > MAX_VALUE ? value.substring(0, MAX_VALUE - 1) + "…" : value;
        return new CodeFinding(kind, l.segmentId(), l.path(), l.number(), "N" + l.number(), l.raw().strip(), shown, count, reason);
    }
}
