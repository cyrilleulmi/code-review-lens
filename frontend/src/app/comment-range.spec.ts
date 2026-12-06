import { describe, expect, it } from 'vitest';
import type { DisplayLine } from './api';
import { commentKey, commentRange, inlineComment, rangeKeys, rangeLabel } from './comment-range';

const line = (type: DisplayLine['type'], oldLine: number | null, newLine: number | null): DisplayLine => ({
  type, oldLine, newLine, key: type === 'del' ? `O${oldLine}` : `N${newLine}`, text: '', own: true, inDiff: true, gapSize: null, refs: null,
});

// ctx 10, del O11, add N11, add N12, ctx N13
const LINES = [line('ctx', 10, 10), line('del', 11, null), line('add', null, 11), line('add', null, 12), line('ctx', 12, 13)];

describe('commentRange', () => {
  it('runs from the line the comment started at to the line clicked, in the order of the block', () => {
    expect(commentRange(LINES, 'N10', 'N12')).toEqual({ start: 'N10', end: 'N12' });
    expect(commentRange(LINES, 'N12', 'O11')).toEqual({ start: 'O11', end: 'N12' });
  });

  it('is one line without another line, or with a line of another block', () => {
    expect(commentRange(LINES, null, 'N12')).toEqual({ start: null, end: 'N12' });
    expect(commentRange(LINES, 'N12', 'N12')).toEqual({ start: null, end: 'N12' });
    expect(commentRange(LINES, 'N99', 'N12')).toEqual({ start: null, end: 'N12' });
  });
});

describe('rangeKeys', () => {
  it('names all lines of the range', () => {
    expect([...rangeKeys(LINES, 'O11', 'N12')]).toEqual(['O11', 'N11', 'N12']);
    expect([...rangeKeys(LINES, null, 'N13')]).toEqual(['N13']);
    expect(rangeKeys(LINES, null, null).size).toBe(0);
  });
});

describe('inlineComment', () => {
  it('describes one line like GitHub does', () => {
    expect(inlineComment('a.ts', 'x', LINES[1], null)).toEqual({ body: 'x', path: 'a.ts', line: 11, side: 'LEFT', oldLine: 11, newLine: null });
  });

  it('adds the first line of a comment on several lines', () => {
    const c = inlineComment('a.ts', 'x', LINES[3], LINES[1]);
    expect(c.line).toBe(12);
    expect(c.side).toBe('RIGHT');
    expect(c.startLine).toBe(11);
    expect(c.startSide).toBe('LEFT');
    expect(c.startOldLine).toBe(11);
    expect(commentKey(c)).toBe('N12');
    expect(rangeLabel(c)).toBe('Zeilen 11–12');
  });

  it('has no range label for one line', () => {
    expect(rangeLabel({ line: 4, startLine: null })).toBeNull();
    expect(rangeLabel({ line: 4, startLine: 4 })).toBeNull();
  });
});
