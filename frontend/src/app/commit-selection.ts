/**
 * The commits the views are narrowed to: none (all changes of the pull request), one, or several at once (Ctrl/Cmd +
 * click toggles one, Shift + click takes the range). A selection is a list of full shas in the order of the pull
 * request (oldest first) - or the single value SINCE_REVIEW. Its form in the address is `…/c/<sha>,<sha>/…`.
 */

/** Commit filter value for "new or changed since my last review" (also in the URL: …/c/since-review). */
export const SINCE_REVIEW = 'since-review';

/** Characters of a sha in the address. */
const SHORT = 12;

/** The selection in the order of the pull request, without duplicates and unknown commits. */
export function ordered(selection: Iterable<string>, order: readonly string[]): string[] {
  const wanted = new Set(selection);
  return order.filter((sha) => wanted.has(sha));
}

/** Adds the commit to the selection, or takes it out when it is in. "Since review" is replaced by the commit. */
export function toggled(selection: readonly string[], sha: string, order: readonly string[]): string[] {
  const commits = selection.filter((s) => s !== SINCE_REVIEW);
  return ordered(commits.includes(sha) ? commits.filter((s) => s !== sha) : [...commits, sha], order);
}

/**
 * The commits from the anchor to `sha`, both included, in either direction. Without a (known) anchor only `sha`.
 * Commits that leave nothing in the diff (`selectable` false) are left out, the two ends excepted.
 */
export function range(anchor: string | null, sha: string, order: readonly string[], selectable: (sha: string) => boolean = () => true): string[] {
  const from = anchor ? order.indexOf(anchor) : -1;
  const to = order.indexOf(sha);
  if (to < 0) {
    return [];
  }
  if (from < 0) {
    return [sha];
  }
  return order.slice(Math.min(from, to), Math.max(from, to) + 1).filter((s) => s === sha || s === anchor || selectable(s));
}

/** The selection as it stands in the address: short shas joined by commas; null = no filter. */
export function commitToken(selection: readonly string[]): string | null {
  return selection.length ? selection.map((s) => s.substring(0, SHORT)).join(',') : null;
}

/** Is this a commit part of an address (one or several shas, or "since-review")? */
export function isCommitToken(token: string | null | undefined): boolean {
  return !!token && (token === SINCE_REVIEW || /^[0-9a-f]{4,40}(,[0-9a-f]{4,40})*$/i.test(token));
}

/**
 * The selection an address names, resolved against the commits of the pull request (shas may be shortened).
 * Unknown commits are dropped; "since-review" stays as it is.
 */
export function fromToken(token: string | null, order: readonly string[]): string[] {
  if (!token) {
    return [];
  }
  if (token === SINCE_REVIEW) {
    return [SINCE_REVIEW];
  }
  const prefixes = token.toLowerCase().split(',').filter(Boolean);
  return order.filter((sha) => prefixes.some((p) => sha.startsWith(p)));
}
