import { describe, expect, it } from 'vitest';
import { diffSides, pairLines, similarity, wordDiff } from './split-diff';

const lines = (types: string) => [...types].map((c) => ({ type: c === '-' ? 'del' : c === '+' ? 'add' : c === '~' ? 'gap' : 'ctx' }));

describe('pairLines', () => {
  it('puts context lines on both sides', () => {
    expect(pairLines(lines('  '))).toEqual([{ left: 0, right: 0 }, { left: 1, right: 1 }]);
  });

  it('puts the n-th deleted line next to the n-th added line of a run', () => {
    expect(pairLines(lines(' --++ '))).toEqual([
      { left: 0, right: 0 },
      { left: 1, right: 3 },
      { left: 2, right: 4 },
      { left: 5, right: 5 },
    ]);
  });

  it('leaves the other side empty for what is left over', () => {
    expect(pairLines(lines('---+'))).toEqual([{ left: 0, right: 3 }, { left: 1, right: null }, { left: 2, right: null }]);
    expect(pairLines(lines('-++'))).toEqual([{ left: 0, right: 1 }, { left: null, right: 2 }]);
  });

  it('keeps pure additions and pure deletions on their side', () => {
    expect(pairLines(lines('++'))).toEqual([{ left: null, right: 0 }, { left: null, right: 1 }]);
    expect(pairLines(lines('--'))).toEqual([{ left: 0, right: null }, { left: 1, right: null }]);
  });

  it('ends a run at context lines and gaps', () => {
    expect(pairLines(lines('- +~-+'))).toEqual([
      { left: 0, right: null },
      { left: 1, right: 1 },
      { left: null, right: 2 },
      { left: 3, right: 3 },
      { left: 4, right: 5 },
    ]);
  });
});

describe('diffSides', () => {
  it('has both sides when lines were removed and added', () => {
    expect(diffSides(lines('-+'))).toBe('both');
    expect(diffSides(lines(' - ~+'))).toBe('both');
  });

  it('has one side for a block with only added or only removed lines, unchanged lines or not', () => {
    expect(diffSides(lines('++~+'))).toBe('new');
    expect(diffSides(lines(' + '))).toBe('new');
    expect(diffSides(lines('--'))).toBe('old');
    expect(diffSides(lines(' -'))).toBe('old');
    expect(diffSides(lines('  '))).toBe('none');
  });

  it('reads the lines hidden in gaps', () => {
    expect(diffSides([{ type: 'del' }, { type: 'gap', hidden: [{ type: 'ctx' }, { type: 'add' }] }])).toBe('both');
  });
});

/** '-text' = removed, '+text' = added, ' text' = unchanged */
const texts = (...rows: string[]) => rows.map((r) => ({ type: r[0] === '-' ? 'del' : r[0] === '+' ? 'add' : 'ctx', text: r.substring(1) }));

describe('pairLines with texts', () => {
  it('puts a changed line next to its old version although a line was inserted in front of it', () => {
    const lines = texts(
      "-import { a, b } from './x';",
      "+import { added } from './new';",
      "+import { a, b, c } from './x';",
    );
    expect(pairLines(lines)).toEqual([{ left: null, right: 1 }, { left: 0, right: 2 }]);
  });

  it('keeps the order and pairs by position between the lines that are the same', () => {
    const lines = texts(
      '-const first = compute(1);',
      '-oldOnly();',
      '-return render(first, second);',
      '+const first = compute(1, options);',
      '+somethingNew();',
      '+somethingElse();',
      '+return render(first, second, third);',
    );
    expect(pairLines(lines)).toEqual([
      { left: 0, right: 3 },
      // different lines between the two pairs: n-th next to n-th, the rest alone
      { left: 1, right: 4 },
      { left: null, right: 5 },
      { left: 2, right: 6 },
    ]);
  });

  it('pairs by position when nothing is alike', () => {
    expect(pairLines(texts('-alpha();', '-beta();', '+gamma = 1;'))).toEqual([{ left: 0, right: 2 }, { left: 1, right: null }]);
  });

  it('does not take brackets alone for the same line', () => {
    expect(similarity('});', '  });')).toBe(0);
    expect(similarity('foo(a, b);', 'bar(c, d);')).toBe(0);
    expect(similarity('const a = load(id);', 'const a = load(id, true);')).toBeGreaterThan(0.8);
    expect(similarity('', '')).toBe(1);
    expect(similarity('x', '')).toBe(0);
  });
});

describe('wordDiff', () => {
  const marked = (text: string, ranges: { start: number; end: number }[]) => ranges.map((r) => text.substring(r.start, r.end));

  it('marks what is gone on the old and what is new on the new side', () => {
    const a = "import { a, b } from './x';";
    const b = "import { a, b, shortName, stepName } from './x';";
    const d = wordDiff(a, b)!;
    expect(marked(a, d.old)).toEqual([]);
    expect(marked(b, d.new)).toEqual([', shortName, stepName']);
  });

  it('marks a replaced word on both sides', () => {
    const a = 'return this.store.commitFilter() === sha;';
    const b = 'return this.store.isCommitSelected(sha);';
    const d = wordDiff(a, b)!;
    expect(marked(a, d.old).join('|')).toContain('commitFilter');
    expect(marked(b, d.new).join('|')).toContain('isCommitSelected');
    expect(marked(b, d.new).join('|')).not.toContain('store');
  });

  it('joins changed words that only white space separates', () => {
    const a = 'const total = price;';
    const b = 'const total = price * quantity + shipping;';
    expect(marked(b, wordDiff(a, b)!.new)).toEqual(['* quantity + shipping']);
  });

  it('ignores a change of the indentation alone', () => {
    const d = wordDiff('  return x;', '      return x;')!;
    expect(d.old).toEqual([]);
    expect(d.new).toEqual([]);
  });

  it('says nothing for equal lines and for lines with too little in common', () => {
    expect(wordDiff('same();', 'same();')).toBeNull();
    expect(wordDiff('const a = load(id);', 'throw new Error(message);')).toBeNull();
  });
});
