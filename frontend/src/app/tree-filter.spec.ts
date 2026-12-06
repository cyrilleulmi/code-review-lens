import { describe, expect, it } from 'vitest';
import { filterTree, labelParts, matchesAll, searchTerms } from './tree-filter';

interface Node {
  label: string;
  children?: Node[];
}

const tree: Node[] = [
  { label: 'Logik', children: [{ label: 'ItemService', children: [{ label: 'reserveStock' }, { label: 'findItems' }] }] },
  { label: 'Tests', children: [{ label: 'ItemServiceTest', children: [{ label: 'reservesStock' }] }] },
  { label: 'Styles', children: [{ label: 'app.scss' }] },
];

const names = (nodes: Node[]): unknown[] => nodes.map((n) => (n.children?.length ? { [n.label]: names(n.children) } : n.label));

describe('tree filter', () => {
  it('keeps the matching entries with the path above them and drops the rest', () => {
    const terms = searchTerms('reserve');
    expect(names(filterTree(tree, (n) => matchesAll(n.label, terms)))).toEqual([
      { Logik: [{ ItemService: ['reserveStock'] }] },
      { Tests: [{ ItemServiceTest: ['reservesStock'] }] },
    ]);
  });

  it('shows only the matching children of a matching entry', () => {
    const terms = searchTerms('item');
    expect(names(filterTree(tree, (n) => matchesAll(n.label, terms)))).toEqual([
      { Logik: [{ ItemService: ['findItems'] }] },
      { Tests: ['ItemServiceTest'] },
    ]);
  });

  it('needs every word, in any order and case', () => {
    expect(matchesAll('ItemService.reserveStock', searchTerms('  STOCK item '))).toBe(true);
    expect(matchesAll('ItemService.reserveStock', searchTerms('stock order'))).toBe(false);
    expect(searchTerms('   ')).toEqual([]);
  });

  it('cuts a label into found and other pieces', () => {
    expect(labelParts('reserveStock', searchTerms('stock res'))).toEqual([
      { text: 'res', hit: true },
      { text: 'erve', hit: false },
      { text: 'Stock', hit: true },
    ]);
    expect(labelParts('app.scss', [])).toEqual([{ text: 'app.scss', hit: false }]);
  });
});
