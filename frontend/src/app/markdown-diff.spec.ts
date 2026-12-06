import { describe, expect, it } from 'vitest';
import { DisplayLine } from './api';
import { changeTarget, markWords, markdownChunks, touches } from './markdown-diff';

/** Lines of a whole file: ' ' context, '+' added, '-' removed, then the text. */
function file(...rows: string[]): DisplayLine[] {
  let oldLine = 0;
  let newLine = 0;
  return rows.map((row) => {
    const type = row[0] === '+' ? 'add' : row[0] === '-' ? 'del' : 'ctx';
    return {
      type, text: row.slice(2), key: null, own: true, inDiff: true, gapSize: null, refs: null,
      oldLine: type === 'add' ? null : ++oldLine,
      newLine: type === 'del' ? null : ++newLine,
    } as DisplayLine;
  });
}

const kinds = (lines: DisplayLine[]) => markdownChunks(lines).map((c) => c.kind);

describe('markdownChunks', () => {
  it('keeps unchanged blocks together and marks a new block', () => {
    const chunks = markdownChunks(file('  # Title', '  ', '  Intro.', '+ ', '+ New paragraph.'));
    expect(chunks.map((c) => c.kind)).toEqual(['same', 'added']);
    expect(chunks[0].html).toContain('<h1');
    expect(chunks[0].html).toContain('Intro.');
    expect(chunks[1].html).toContain('New paragraph.');
    expect(chunks[1].lines.map((l) => l.text)).toEqual(['New paragraph.']);
  });

  it('marks the changed words of a changed block', () => {
    const chunks = markdownChunks(file('  # Title', '  ', '- The tool shows **old** words.', '+ The tool shows **new** words.', '  ', '  End.'));
    expect(chunks.map((c) => c.kind)).toEqual(['same', 'changed', 'same']);
    const changed = chunks[1];
    expect(changed.inline).toBe(true);
    expect(changed.html).toContain('<strong><del class="md-del">old</del><ins class="md-ins">new</ins></strong>');
    expect(changed.lines.map((l) => l.type)).toEqual(['del', 'add']);
  });

  it('only marks a block whose text changed too much to match its words', () => {
    const chunks = markdownChunks(file('- Something else entirely.', '+ A completely different sentence here.'));
    expect(chunks[0].kind).toBe('changed');
    expect(chunks[0].inline).toBe(false);
    expect(chunks[0].html).not.toContain('md-ins');
  });

  it('leaves a marker where a block was removed', () => {
    const chunks = markdownChunks(file('  First.', '  ', '- Gone.', '- ', '  Last.'));
    expect(chunks.map((c) => c.kind)).toEqual(['same', 'removed', 'same']);
    expect(chunks[1].lines.filter((l) => l.type === 'del').map((l) => l.text)).toEqual(['Gone.', '']);
    expect(chunks[2].html).toContain('Last.');
  });

  it('counts a line removed inside a list as a change of the list', () => {
    expect(kinds(file('  - one', '- - two', '  - three'))).toEqual(['changed']);
  });

  it('marks a changed Mermaid diagram as a whole, its source stays intact', () => {
    const chunks = markdownChunks(file('  ```mermaid', '  graph TD', '-   A --> B', '+   A --> C', '  ```'));
    expect(chunks[0].kind).toBe('changed');
    expect(chunks[0].inline).toBe(false);
    expect(chunks[0].html).toContain('A --&gt; C');
  });

  it('shows a file that is new as a whole without marks', () => {
    expect(kinds(file('+ # New', '+ ', '+ Text.'))).toEqual(['same']);
  });
});

describe('markWords', () => {
  it('marks added words over several elements and puts removed ones where they stood', () => {
    const html = markWords('<p>Run the <a href="x">fast check</a> now.</p>', '<p>Run the <a href="x">check</a> now.</p>')!;
    expect(html).toContain('<ins class="md-ins">fast</ins> check');
    expect(markWords('<p>Keep this here.</p>', '<p>Keep all of this here.</p>')).toContain('<del class="md-del">all of</del> this');
  });
});

describe('touches', () => {
  it('finds the changes of one block in the preview of the whole file', () => {
    const chunks = markdownChunks(file('  # Title', '  ', '- Old.', '+ New.', '  ', '  Text.', '+ ', '+ Added.'));
    const block = { newLines: new Set([3]), oldLines: new Set([3]) };
    expect(chunks.filter((c) => touches(c, block)).map((c) => c.kind)).toEqual(['changed']);
    expect(chunks.filter((c) => touches(c, { newLines: new Set([7]), oldLines: new Set<number>() })).map((c) => c.kind)).toEqual(['added']);
  });
});

describe('changeTarget', () => {
  it('points to the first new line, else to the first removed one', () => {
    expect(changeTarget(file('  a', '- b', '+ c').slice(1))).toEqual({ line: 2, old: false });
    expect(changeTarget(file('  a', '- b').slice(1))).toEqual({ line: 2, old: true });
  });
});
