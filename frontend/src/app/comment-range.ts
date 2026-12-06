import type { Comment, DisplayLine, NewComment } from './api';
import { t } from './i18n';

/**
 * Comments on several lines (like GitHub's and GitLab's): the comment button of a line starts a comment there,
 * Shift + click on the button of another line of the same block widens it to all lines in between. The comment
 * belongs to its last line (the threads are shown there); the first line goes with it as startLine.
 */

/** The range from the line the comment started at to the line clicked, in the order of the block. */
export function commentRange(lines: readonly DisplayLine[], anchorKey: string | null, key: string): { start: string | null; end: string } {
  if (!anchorKey || anchorKey === key) {
    return { start: null, end: key };
  }
  const a = lines.findIndex((l) => l.key === anchorKey);
  const b = lines.findIndex((l) => l.key === key);
  if (a < 0 || b < 0) {
    return { start: null, end: key };
  }
  return a < b ? { start: anchorKey, end: key } : { start: key, end: anchorKey };
}

/** The keys of the lines of a range, both ends included (for marking them while the comment is written). */
export function rangeKeys(lines: readonly DisplayLine[], start: string | null, end: string | null): ReadonlySet<string> {
  if (!end) return new Set();
  const b = lines.findIndex((l) => l.key === end);
  const a = start ? lines.findIndex((l) => l.key === start) : b;
  if (a < 0 || b < 0) return new Set();
  return new Set(lines.slice(Math.min(a, b), Math.max(a, b) + 1).filter((l) => l.key && l.type !== 'gap').map((l) => l.key!));
}

/** An inline comment on the line `end`, with the first line `start` (null: one line). */
export function inlineComment(path: string, body: string, end: DisplayLine, start: DisplayLine | null): NewComment {
  const comment: NewComment = {
    body,
    path,
    line: end.type === 'del' ? end.oldLine : end.newLine,
    side: end.type === 'del' ? 'LEFT' : 'RIGHT',
    oldLine: end.oldLine,
    newLine: end.newLine,
  };
  if (start && start.key !== end.key) {
    comment.startLine = start.type === 'del' ? start.oldLine : start.newLine;
    comment.startSide = start.type === 'del' ? 'LEFT' : 'RIGHT';
    comment.startOldLine = start.oldLine;
    comment.startNewLine = start.newLine;
  }
  return comment;
}

/** The line key a comment to post belongs to: its last line. */
export function commentKey(c: NewComment): string | null {
  return c.line == null ? null : (c.side === 'LEFT' ? 'O' : 'N') + c.line;
}

/** "Zeilen 11–14" for a comment on several lines, null for one line. */
export function rangeLabel(c: Pick<Comment, 'startLine' | 'line'> | Pick<NewComment, 'startLine' | 'line'>): string | null {
  if (c.startLine == null || c.line == null || c.startLine === c.line) return null;
  return t('Zeilen {from}–{to}', { from: c.startLine, to: c.line });
}
