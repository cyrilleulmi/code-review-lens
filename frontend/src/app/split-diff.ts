/**
 * Side-by-side view of a diff: which lines of a block stand next to each other. Old code (context + deleted lines)
 * is on the left, new code (context + added lines) on the right.
 */

/** Indices into the list of lines; null = that side is empty in this row. A context line or gap is on both sides. */
export interface LinePair {
  left: number | null;
  right: number | null;
}

/** A line to pair: its type and, when known, its text (lines without text are paired by position only). */
export interface PairLine {
  type: string;
  text?: string | null;
}

/** From this similarity (0..1) on, a removed and an added line are the same line, changed. */
export const SAME_LINE = 0.5;
/** Runs with more removed × added lines than this are paired by position only (the alignment is quadratic). */
const MAX_ALIGN = 20000;
/** Lines with more tokens (old × new) than this get no word marks. */
const MAX_WORDS = 40000;

/**
 * Pairs the lines of a unified diff for the side-by-side view. Context lines and gaps end a run of changed lines and
 * take both sides. Within a run, removed and added lines that are the same line with a change (similarity from
 * SAME_LINE on) stand next to each other, in order; between two such pairs the n-th removed line stands next to the
 * n-th added one (like GitHub's split view), and what is left over has an empty other side. So a line inserted in
 * front of a changed one no longer pushes it out of its row.
 */
export function pairLines(lines: readonly PairLine[]): LinePair[] {
  const result: LinePair[] = [];
  let dels: number[] = [];
  let adds: number[] = [];
  const byPosition = (d: number[], a: number[]) => {
    for (let n = 0; n < Math.max(d.length, a.length); n++) {
      result.push({ left: d[n] ?? null, right: a[n] ?? null });
    }
  };
  const flush = () => {
    let d = 0;
    let a = 0;
    for (const [di, ai] of sameLines(dels.map((i) => lines[i].text), adds.map((i) => lines[i].text))) {
      byPosition(dels.slice(d, di), adds.slice(a, ai));
      result.push({ left: dels[di], right: adds[ai] });
      d = di + 1;
      a = ai + 1;
    }
    byPosition(dels.slice(d), adds.slice(a));
    dels = [];
    adds = [];
  };
  lines.forEach((line, i) => {
    if (line.type === 'del') {
      dels.push(i);
    } else if (line.type === 'add') {
      adds.push(i);
    } else {
      flush();
      result.push({ left: i, right: i });
    }
  });
  flush();
  return result;
}

/**
 * The pairs (index of the removed, index of the added line) that are the same line with a change: the alignment in
 * order with the highest total similarity, only pairs from SAME_LINE on.
 */
function sameLines(removed: readonly (string | null | undefined)[], added: readonly (string | null | undefined)[]): [number, number][] {
  const n = removed.length;
  const m = added.length;
  if (!n || !m || n * m > MAX_ALIGN) {
    return [];
  }
  const sim: number[][] = removed.map((r) => added.map((a) => {
    const s = r == null || a == null ? 0 : similarity(r, a);
    return s >= SAME_LINE ? s : 0;
  }));
  if (!sim.some((row) => row.some((s) => s > 0))) {
    return [];
  }
  // best[i][j]: highest total over the first i removed and the first j added lines
  const best: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const pair = sim[i - 1][j - 1] > 0 ? best[i - 1][j - 1] + sim[i - 1][j - 1] : 0;
      best[i][j] = Math.max(best[i - 1][j], best[i][j - 1], pair);
    }
  }
  const pairs: [number, number][] = [];
  for (let i = n, j = m; i > 0 && j > 0;) {
    const s = sim[i - 1][j - 1];
    if (s > 0 && best[i][j] === best[i - 1][j - 1] + s) {
      pairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (best[i][j] === best[i - 1][j]) {
      i--;
    } else {
      j--;
    }
  }
  return pairs.reverse();
}

interface Token {
  text: string;
  start: number;
}

/** Words, numbers, runs of white space and single other characters, with their position in the text. */
function tokens(text: string): Token[] {
  return [...text.matchAll(/[\p{L}_$][\p{L}\p{N}_$]*|\p{N}+|\s+|[^\s]/gu)].map((m) => ({ text: m[0], start: m.index }));
}

const isSpace = (t: Token) => t.text.trim() === '';

/**
 * How much two lines have in common, 0 (nothing) to 1 (the same apart from white space): the share of their tokens
 * that occur in both (Dice coefficient over words, numbers and punctuation). Punctuation alone makes no line the
 * same: two lines that share only brackets and commas are different lines.
 */
export function similarity(a: string, b: string): number {
  const ta = tokens(a).filter((t) => !isSpace(t)).map((t) => t.text);
  const tb = tokens(b).filter((t) => !isSpace(t)).map((t) => t.text);
  if (!ta.length || !tb.length) {
    return ta.length === tb.length ? 1 : 0;
  }
  const counts = new Map<string, number>();
  ta.forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1));
  let common = 0;
  let words = 0;
  for (const t of tb) {
    const left = counts.get(t) ?? 0;
    if (left > 0) {
      counts.set(t, left - 1);
      common++;
      words += /[\p{L}\p{N}]/u.test(t) ? 1 : 0;
    }
  }
  return words === 0 ? 0 : (2 * common) / (ta.length + tb.length);
}

/** A range of characters of a line: start inclusive, end exclusive. */
export interface TextRange {
  start: number;
  end: number;
}

/**
 * What changed within a line: the ranges of the old text that are gone and those of the new text that are new
 * (longest common subsequence over the tokens; white space between two changed tokens belongs to the change).
 * at: for each old range, the position in the new text where it stood (to show it there struck out).
 * null when the lines are equal, or are not the same line at all (similarity below SAME_LINE): marking nearly
 * everything would say nothing.
 */
export function wordDiff(oldText: string, newText: string): { old: TextRange[]; new: TextRange[]; at: number[] } | null {
  if (oldText === newText || similarity(oldText, newText) < SAME_LINE) {
    return null;
  }
  const a = tokens(oldText);
  const b = tokens(newText);
  if (!a.length || !b.length || a.length * b.length > MAX_WORDS) {
    return null;
  }
  // lcs[i][j]: length of the longest common subsequence of a[i..] and b[j..]
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i].text === b[j].text ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const keptA = new Array<boolean>(a.length).fill(false);
  const keptB = new Array<boolean>(b.length).fill(false);
  // where an old token would stand in the new text: before the new token that follows it
  const atA = new Array<number>(a.length).fill(newText.length);
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i].text === b[j].text) {
      atA[i] = b[j].start;
      keptA[i++] = true;
      keptB[j++] = true;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      atA[i++] = b[j].start;
    } else {
      j++;
    }
  }
  const old = ranges(a, keptA);
  const at = old.map((r) => atA[a.findIndex((t) => t.start === r.start)] ?? newText.length);
  return { old, new: ranges(b, keptB), at };
}

/** The changed tokens as ranges; changed neighbours, and those with only white space between them, are one range. */
function ranges(list: Token[], kept: boolean[]): TextRange[] {
  const result: TextRange[] = [];
  let bridge = false; // only white space since the last changed token
  list.forEach((t, i) => {
    const end = t.start + t.text.length;
    const last = result[result.length - 1];
    if (!kept[i]) {
      if (last && (last.end === t.start || bridge)) {
        last.end = end;
      } else if (!isSpace(t)) {
        // white space alone starts no range: a change of the indentation is not worth a mark
        result.push({ start: t.start, end });
      }
      bridge = result.length > 0;
    } else if (!isSpace(t)) {
      bridge = false;
    }
  });
  // white space at the edges of a range is not part of the change
  const text = list.map((t) => t.text).join('');
  const base = list[0]?.start ?? 0;
  for (const r of result) {
    while (r.end > r.start && text[r.end - 1 - base].trim() === '') r.end--;
    while (r.end > r.start && text[r.start - base].trim() === '') r.start++;
  }
  return result.filter((r) => r.end > r.start);
}

/** A line of a block; gaps bring the lines they hide. */
interface SideLine {
  type: string;
  hidden?: readonly SideLine[] | null;
}

/**
 * What a block has to put side by side: 'both' = removed and added lines, so old and new differ on both sides;
 * 'new' = only added lines, 'old' = only removed lines, 'none' = no changed line. Without lines on both sides one
 * half would only repeat the unchanged lines of the other with holes in between, so such a block stays in one column.
 */
export function diffSides(lines: readonly SideLine[]): 'both' | 'new' | 'old' | 'none' {
  let removed = false;
  let added = false;
  const walk = (list: readonly SideLine[]) => {
    for (const line of list) {
      removed ||= line.type === 'del';
      added ||= line.type === 'add';
      if (line.hidden?.length) walk(line.hidden);
    }
  };
  walk(lines);
  return removed && added ? 'both' : removed ? 'old' : added ? 'new' : 'none';
}
