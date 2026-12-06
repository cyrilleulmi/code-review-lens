import type { Comment } from './api';

/**
 * Is the opened pull request still current? The UI asks the code host in the background (every FRESHNESS_MS while
 * the page is visible, and when the window gets the focus again) for its head and its comments: new commits light
 * up the reload button, new comments are shown at once and counted until they are looked at.
 */

/** How often the host is asked while the page is visible. */
export const FRESHNESS_MS = 60_000;
/** Getting the focus back asks again, unless the last answer is younger than this. */
export const FRESHNESS_FOCUS_MS = 15_000;

/** Has the PR moved on? Only when the host named its head (null: it cannot say). */
export function hasNewCommits(loadedHead: string | null | undefined, hostHead: string | null | undefined): boolean {
  return !!loadedHead && !!hostHead && loadedHead !== hostHead;
}

/** The comments the host has now that were not known before (ids), oldest first. */
export function newComments(known: readonly Comment[], now: readonly Comment[]): Comment[] {
  const ids = new Set(known.map((c) => c.id));
  return now.filter((c) => !ids.has(c.id));
}
