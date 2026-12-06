import { ChangeDetectionStrategy, Component, ElementRef, ViewEncapsulation, afterRenderEffect, computed, inject, input } from '@angular/core';
import DOMPurify from 'dompurify';
import { Marked, Tokens } from 'marked';
import { highlightBlock } from './highlight';
import { t } from './i18n';
import { theme } from './theme';

/**
 * Markdown as GitHub and GitLab show it (GFM: tables, task lists, strikethrough, autolinks), for Markdown files, the
 * description of a pull request and comments. The HTML is sanitised (no scripts, no event handlers, no styles); links
 * open in a new tab. Code blocks are highlighted; a ```mermaid block becomes a placeholder that the component turns
 * into a diagram (mermaid is loaded only when a page has one).
 */

/** Class of a Mermaid placeholder; its text is the source of the diagram. */
export const MERMAID_CLASS = 'md-mermaid';

function parser(breaks: boolean): Marked {
  const marked = new Marked({ gfm: true, breaks });
  marked.use({
    renderer: {
      code({ text, lang }: Tokens.Code): string {
        const language = (lang ?? '').trim().split(/\s+/)[0].toLowerCase();
        if (language === 'mermaid') {
          return `<pre class="${MERMAID_CLASS}">${escapeHtml(text)}</pre>\n`;
        }
        return `<pre class="md-code"><code>${highlightBlock(text, language)}</code></pre>\n`;
      },
    },
  });
  return marked;
}

const PARSERS = { text: parser(false), comment: parser(true) };

let hooked = false;

/** Links leave the app: a new tab, without access to this page. */
function hookLinks(): void {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A' && node.getAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
}

/**
 * Markdown to safe HTML. breaks: a single line break is a break (like comments on GitHub and GitLab), not for files
 * and descriptions where a paragraph runs over several lines.
 */
export function renderMarkdown(text: string, breaks = false): string {
  return sanitize((breaks ? PARSERS.comment : PARSERS.text).parse(text ?? '', { async: false }));
}

/** The parser of files and descriptions, for those who render a file block by block (markdown-diff). */
export function fileParser(): Marked {
  return PARSERS.text;
}

/** HTML from the parser made safe (see renderMarkdown). */
export function sanitize(html: string): string {
  hookLinks();
  // task lists keep their (disabled) checkboxes; no forms, no inline styles: colours come from the theme
  return DOMPurify.sanitize(html, { FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select'], FORBID_ATTR: ['style'] });
}

/** Is this file a Markdown file? */
export function isMarkdown(path: string | null | undefined): boolean {
  return !!path && /\.(md|markdown|mdx?)$/i.test(path);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

let mermaidCount = 0;

/**
 * Turns the Mermaid placeholders under root into diagrams; a diagram that cannot be drawn keeps its source and says
 * why in its tooltip. Drawn in the other theme before: drawn again.
 */
export async function renderMermaid(root: HTMLElement, dark: boolean): Promise<void> {
  const look = dark ? 'dark' : 'default';
  if (root.dataset['mermaidTheme'] && root.dataset['mermaidTheme'] !== look) {
    for (const figure of root.querySelectorAll<HTMLElement>('.md-diagram')) {
      const pre = document.createElement('pre');
      pre.className = MERMAID_CLASS;
      pre.textContent = figure.dataset['source'] ?? '';
      figure.replaceWith(pre);
    }
  }
  root.dataset['mermaidTheme'] = look;
  const blocks = [...root.querySelectorAll<HTMLElement>(`pre.${MERMAID_CLASS}:not([data-pending])`)];
  if (!blocks.length) return;
  blocks.forEach((b) => (b.dataset['pending'] = ''));
  const mermaid = (await import('mermaid')).default;
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: look });
  for (const block of blocks) {
    const source = block.textContent ?? '';
    try {
      const { svg } = await mermaid.render(`md-mermaid-${++mermaidCount}`, source);
      const figure = document.createElement('div');
      figure.className = 'md-diagram';
      figure.innerHTML = svg;
      figure.dataset['source'] = source;
      if (block.isConnected) {
        block.replaceWith(figure);
      }
    } catch (e) {
      block.classList.add('md-mermaid-error');
      block.title = t('Mermaid-Diagramm nicht darstellbar: {error}', { error: e instanceof Error ? e.message : String(e) });
    }
  }
}

/** How rendered Markdown looks (class md; global: the HTML is set as innerHTML). */
export const MARKDOWN_STYLES = `
    .md { font-size: 13px; line-height: 1.6; color: var(--fg); overflow-wrap: anywhere; }
    .md.compact { line-height: 1.5; }
    .md > :first-child { margin-top: 0; }
    .md > :last-child { margin-bottom: 0; }
    .md p, .md ul, .md ol, .md blockquote, .md table, .md pre { margin: 0 0 10px; }
    .md.compact p, .md.compact ul, .md.compact ol, .md.compact pre { margin-bottom: 6px; }
    .md h1, .md h2, .md h3, .md h4, .md h5, .md h6 { margin: 18px 0 8px; font-weight: 600; line-height: 1.3; }
    .md h1 { font-size: 1.6em; padding-bottom: 6px; border-bottom: 1px solid var(--border); }
    .md h2 { font-size: 1.35em; padding-bottom: 4px; border-bottom: 1px solid var(--border); }
    .md h3 { font-size: 1.15em; }
    .md h4, .md h5, .md h6 { font-size: 1em; }
    .md ul, .md ol { padding-left: 2em; }
    .md li + li { margin-top: 2px; }
    .md li > input[type='checkbox'] { margin: 0 6px 0 -1.4em; vertical-align: middle; }
    .md a { color: var(--accent-fg); text-decoration: none; }
    .md a:hover { text-decoration: underline; }
    .md blockquote { padding: 0 12px; color: var(--fg-muted); border-left: 3px solid var(--border-strong); }
    .md hr { border: none; border-top: 1px solid var(--border); margin: 14px 0; }
    .md img { max-width: 100%; }
    .md code { font-family: var(--font-code); font-size: 0.9em; padding: 1px 5px; border-radius: 4px; background: var(--bg-hover); }
    .md pre { padding: 10px 12px; border-radius: 6px; background: var(--bg-panel-2); border: 1px solid var(--border); overflow-x: auto; }
    .md pre code { padding: 0; background: none; font-size: var(--code-size); line-height: 1.5; color: var(--code-fg); }
    .md table { border-collapse: collapse; display: block; overflow-x: auto; }
    .md th, .md td { padding: 5px 12px; border: 1px solid var(--border-strong); }
    .md th { font-weight: 600; background: var(--bg-panel-2); }
    .md pre.md-mermaid { font-family: var(--font-code); font-size: 12px; color: var(--fg-muted); white-space: pre-wrap; }
    .md pre.md-mermaid-error { border-color: var(--warn); }
    .md .md-diagram { margin: 0 0 10px; overflow-x: auto; }
    .md .md-diagram svg { max-width: 100%; height: auto; }
`;

/** Markdown rendered in place, Mermaid diagrams drawn in the colours of the theme. */
@Component({
  selector: 'app-markdown',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  template: `<div class="md" [class.compact]="breaks()" [innerHTML]="html()"></div>`,
  styles: [`
    app-markdown { display: block; min-width: 0; }
  `, MARKDOWN_STYLES],
})
export class Markdown {
  /** the Markdown text */
  readonly text = input<string | null | undefined>('');
  /** single line breaks are breaks (comments) */
  readonly breaks = input(false);

  protected readonly html = computed(() => renderMarkdown(this.text() ?? '', this.breaks()));
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    afterRenderEffect(() => {
      this.html();
      const dark = theme() === 'dark';
      void renderMermaid(this.host.nativeElement, dark);
    });
  }
}
