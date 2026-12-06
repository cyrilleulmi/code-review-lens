/**
 * Search in the review tree, as IntelliJ filters a tool window: only the entries that match stay, with the path of
 * categories and groups above them. Every word of the query has to occur (case ignored), in the name of the entry,
 * its hint or - for a block - its code.
 */

/** The words of a query, lower case; empty when there is nothing to search. */
export function searchTerms(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter((w) => w.length > 0);
}

/** Does the text contain every term? */
export function matchesAll(text: string, terms: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return terms.every((term) => lower.includes(term));
}

/**
 * The tree with only the entries that match or have a matching entry below them. A matching entry keeps only its
 * matching children: the rest is filtered out, as in IntelliJ.
 */
export function filterTree<T extends { children?: T[] }>(nodes: readonly T[], matches: (node: T) => boolean): T[] {
  const result: T[] = [];
  for (const node of nodes) {
    const children = node.children?.length ? filterTree(node.children, matches) : [];
    if (children.length || matches(node)) {
      result.push({ ...node, children });
    }
  }
  return result;
}

/** A piece of a label: hit = it is a found term (shown highlighted). */
export interface LabelPart {
  text: string;
  hit: boolean;
}

/** The label cut into found and other pieces, for highlighting the terms in it. */
export function labelParts(label: string, terms: readonly string[]): LabelPart[] {
  if (!terms.length) {
    return [{ text: label, hit: false }];
  }
  const lower = label.toLowerCase();
  const hit = new Array<boolean>(label.length).fill(false);
  for (const term of terms) {
    for (let at = lower.indexOf(term); at >= 0; at = lower.indexOf(term, at + 1)) {
      hit.fill(true, at, at + term.length);
    }
  }
  const parts: LabelPart[] = [];
  for (let i = 0; i < label.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.hit === hit[i]) {
      last.text += label[i];
    } else {
      parts.push({ text: label[i], hit: hit[i] });
    }
  }
  return parts;
}
