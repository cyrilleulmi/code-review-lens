import { describe, expect, it } from 'vitest';
import type { Comment } from './api';
import { hasNewCommits, newComments } from './freshness';

const comment = (id: number): Comment => ({
  id, kind: 'issue', path: null, line: null, side: null, key: null, body: '', author: 'anna', avatarUrl: null,
  createdAt: '2026-12-01T10:00:00Z', url: '', inReplyTo: null,
});

describe('freshness', () => {
  it('knows new commits only when the host names its head', () => {
    expect(hasNewCommits('aaa', 'bbb')).toBe(true);
    expect(hasNewCommits('aaa', 'aaa')).toBe(false);
    expect(hasNewCommits('aaa', null)).toBe(false);
    expect(hasNewCommits(undefined, 'bbb')).toBe(false);
  });

  it('finds the comments that were not known', () => {
    expect(newComments([comment(1), comment(2)], [comment(1), comment(2), comment(3)]).map((c) => c.id)).toEqual([3]);
    expect(newComments([comment(1)], [])).toEqual([]);
  });
});
