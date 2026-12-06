import { describe, expect, it } from 'vitest';
import { MERMAID_CLASS, isMarkdown, renderMarkdown } from './markdown';

describe('renderMarkdown', () => {
  it('renders GitHub Markdown: headings, tables, task lists, code', () => {
    const html = renderMarkdown('# Title\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] open\n\n```ts\nconst a = 1;\n```');
    expect(html).toContain('<h1');
    expect(html).toContain('<table>');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('disabled');
    expect(html).toContain('class="md-code"');
    expect(html).toContain('hljs-keyword');
  });

  it('removes scripts, event handlers and inline styles', () => {
    const html = renderMarkdown('<script>alert(1)</script><img src="x.png" onerror="alert(2)"><p style="color: red">x</p>\n\n[a](javascript:alert(3))');
    expect(html).toContain('<a');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('style=');
    expect(html).not.toContain('javascript:');
  });

  it('opens links in a new tab', () => {
    expect(renderMarkdown('[docs](https://example.com)')).toContain('target="_blank"');
    expect(renderMarkdown('[docs](https://example.com)')).toContain('rel="noopener noreferrer"');
  });

  it('turns a mermaid block into a placeholder with its source', () => {
    const html = renderMarkdown('```mermaid\ngraph TD\n  A --> B\n```');
    expect(html).toContain(`<pre class="${MERMAID_CLASS}">`);
    expect(html).toContain('A --&gt; B');
  });

  it('keeps single line breaks only for comments', () => {
    expect(renderMarkdown('one\ntwo', true)).toContain('<br>');
    expect(renderMarkdown('one\ntwo')).not.toContain('<br>');
  });
});

describe('isMarkdown', () => {
  it('knows Markdown files by their extension', () => {
    expect(isMarkdown('docs/README.md')).toBe(true);
    expect(isMarkdown('CHANGELOG.markdown')).toBe(true);
    expect(isMarkdown('src/app.ts')).toBe(false);
    expect(isMarkdown(null)).toBe(false);
  });
});
