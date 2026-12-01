import { describe, expect, it } from 'vitest';
import { SINCE_REVIEW, commitToken, fromToken, isCommitToken, range, toggled } from './commit-selection';

const order = ['aaaa1111aaaa1111', 'bbbb2222bbbb2222', 'cccc3333cccc3333', 'dddd4444dddd4444'];
const [a, b, c, d] = order;

describe('commit selection', () => {
  it('toggles a commit in and out, keeping the order of the pull request', () => {
    expect(toggled([], c, order)).toEqual([c]);
    expect(toggled([c], a, order)).toEqual([a, c]);
    expect(toggled([a, c], b, order)).toEqual([a, b, c]);
    expect(toggled([a, b, c], b, order)).toEqual([a, c]);
    expect(toggled([a], a, order)).toEqual([]);
  });

  it('replaces «since review» by the commit', () => {
    expect(toggled([SINCE_REVIEW], b, order)).toEqual([b]);
  });

  it('takes the range from the anchor in either direction', () => {
    expect(range(a, c, order)).toEqual([a, b, c]);
    expect(range(d, b, order)).toEqual([b, c, d]);
    expect(range(b, b, order)).toEqual([b]);
    expect(range(null, c, order)).toEqual([c]);
    expect(range('unknown', c, order)).toEqual([c]);
    expect(range(a, 'unknown', order)).toEqual([]);
  });

  it('leaves commits without lines in the diff out of a range, except its ends', () => {
    expect(range(a, d, order, (sha) => sha !== b)).toEqual([a, c, d]);
    expect(range(a, b, order, (sha) => sha !== b)).toEqual([a, b]);
  });

  it('writes the selection into the address and reads it back', () => {
    expect(commitToken([])).toBeNull();
    expect(commitToken([a])).toBe('aaaa1111aaaa');
    expect(commitToken([a, c])).toBe('aaaa1111aaaa,cccc3333cccc');
    expect(commitToken([SINCE_REVIEW])).toBe(SINCE_REVIEW);
    expect(fromToken('aaaa1111aaaa,cccc3333cccc', order)).toEqual([a, c]);
    // order of the pull request, whatever the address says; unknown commits are dropped
    expect(fromToken('cccc,AAAA,ffff', order)).toEqual([a, c]);
    expect(fromToken(SINCE_REVIEW, order)).toEqual([SINCE_REVIEW]);
    expect(fromToken(null, order)).toEqual([]);
  });

  it('recognises the commit part of an address', () => {
    expect(isCommitToken('aaaa1111')).toBe(true);
    expect(isCommitToken('aaaa1111,bbbb2222')).toBe(true);
    expect(isCommitToken(SINCE_REVIEW)).toBe(true);
    expect(isCommitToken('flow')).toBe(false);
    expect(isCommitToken('aaaa1111,')).toBe(false);
    expect(isCommitToken(undefined)).toBe(false);
  });
});
