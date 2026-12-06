import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, ViewEncapsulation, afterNextRender, afterRenderEffect, computed, inject,
  input, output, signal,
} from '@angular/core';
import { Token, TokensList } from 'marked';
import { DisplayLine } from './api';
import { flattenLines, highlightLines } from './highlight';
import { t } from './i18n';
import { MARKDOWN_STYLES, MERMAID_CLASS, fileParser, renderMarkdown, renderMermaid, sanitize } from './markdown';
import { wordDiff } from './split-diff';
import { theme } from './theme';

/**
 * A Markdown file rendered with its changes: the file is cut into its blocks (paragraph, heading, list, table, code …),
 * each block knows its lines of the diff. A new block is green, a changed one has a bar and – where the words can be
 * matched – the added words marked and the removed ones struck out in place; removed blocks leave a red marker. A click
 * on a change shows its lines of Markdown as a diff.
 */

/** How a part of the file changed. */
export type ChunkKind = 'same' | 'added' | 'changed' | 'removed';

/** A part of the rendered file: unchanged blocks are joined, each change is a part of its own. */
export interface MdChunk {
  kind: ChunkKind;
  /** rendered, safe HTML ('' for a removed part) */
  html: string;
  /** the lines of the diff behind a change (empty for unchanged parts) */
  lines: DisplayLine[];
  /** the changed words are marked in html */
  inline: boolean;
}

/** A line of the source: its line of the diff and the block it belongs to. */
interface SourceLine {
  line: DisplayLine;
  block: number;
}

/**
 * The file as parts, from the lines of the whole file (context, added and removed lines; gaps bring their hidden
 * lines). A file that is new as a whole has nothing to compare: one unchanged part.
 */
export function markdownChunks(displayLines: DisplayLine[]): MdChunk[] {
  const all = flattenLines(displayLines).map((f) => f.line).filter((l) => l.type !== 'gap');
  const isNew = (l: DisplayLine) => l.type !== 'del' && l.newLine != null;
  const newLines = all.filter(isNew);
  const source = newLines.map((l) => clean(l.text)).join('\n');
  const parser = fileParser();
  const tokens = parser.lexer(source);
  const render = (list: Token[]) =>
    sanitize(parser.parser(Object.assign(list, { links: tokens.links }) as TokensList));

  if (!all.some((l) => l.type !== 'add')) {
    return [{ kind: 'same', html: sanitize(parser.parser(tokens)), lines: [], inline: false }];
  }

  // the block of every new line, from where its token starts and ends in the source
  const blockOfLine = new Array<number>(newLines.length).fill(-1);
  let cursor = 0;
  tokens.forEach((token, index) => {
    const found = source.indexOf(token.raw, cursor);
    const start = found < 0 ? cursor : found;
    const end = start + token.raw.length;
    const first = lineAt(source, start);
    const last = lineAt(source, Math.max(start, end - 1));
    // a token may start with the line break that ends the line before (blank lines): that line stays with its block
    for (let i = first; i <= last && i < newLines.length; i++) {
      if (blockOfLine[i] < 0) blockOfLine[i] = index;
    }
    cursor = end;
  });
  // lines the lexer left out (trailing blank lines) go with the block before them
  for (let i = 0; i < blockOfLine.length; i++) {
    if (blockOfLine[i] < 0) blockOfLine[i] = i > 0 ? blockOfLine[i - 1] : 0;
  }

  // every line of the diff with its block; removed lines go with the block they were changed into, the block they sat
  // in, or – a whole removed block – before the next block (block = -1 - next block)
  const lines: SourceLine[] = [];
  let newIndex = 0;
  for (const line of all) {
    lines.push({ line, block: isNew(line) ? blockOfLine[newIndex++] : NaN });
  }
  for (let i = 0; i < lines.length; i++) {
    if (!Number.isNaN(lines[i].block)) continue;
    let end = i;
    while (end < lines.length && Number.isNaN(lines[end].block)) end++;
    const before = i > 0 ? lines[i - 1] : null;
    const after = end < lines.length ? lines[end] : null;
    let block: number;
    if (after && after.line.type === 'add') block = after.block;
    else if (before && before.line.type === 'add') block = before.block;
    else if (before && after && before.block === after.block) block = after.block;
    else block = -1 - (after ? after.block : tokens.length);
    for (let k = i; k < end; k++) lines[k].block = block;
    i = end - 1;
  }

  const chunks: MdChunk[] = [];
  const same = (html: string) => {
    const last = chunks[chunks.length - 1];
    if (last?.kind === 'same') last.html += html;
    else chunks.push({ kind: 'same', html, lines: [], inline: false });
  };
  const removedBefore = (block: number) => {
    const removed = lines.filter((l) => l.block === -1 - block).map((l) => l.line);
    if (removed.some((l) => clean(l.text).trim() !== '')) {
      chunks.push({ kind: 'removed', html: '', lines: removed, inline: false });
    }
  };
  tokens.forEach((token, index) => {
    removedBefore(index);
    const own = lines.filter((l) => l.block === index).map((l) => l.line);
    const changed = own.some((l) => l.type !== 'ctx');
    const html = render([token]);
    if (token.type === 'space') {
      // blank lines: only removed text between them is worth a marker
      if (own.some((l) => l.type === 'del' && clean(l.text).trim() !== '')) {
        chunks.push({ kind: 'removed', html: '', lines: own, inline: false });
      }
      same(html);
      return;
    }
    if (!changed) {
      same(html);
      return;
    }
    if (!own.some((l) => l.type !== 'add')) {
      chunks.push({ kind: 'added', html, lines: own, inline: false });
      return;
    }
    const oldText = own.filter((l) => l.type !== 'add').map((l) => clean(l.text)).join('\n');
    const marked = oldText.trim() ? markWords(html, renderMarkdown(oldText)) : null;
    chunks.push({ kind: 'changed', html: marked ?? html, lines: own, inline: marked != null });
  });
  removedBefore(tokens.length);
  return chunks;
}

function clean(text: string | null): string {
  return (text ?? '').replace(/\r$/, '');
}

function lineAt(source: string, offset: number): number {
  let n = 0;
  for (let i = source.indexOf('\n'); i >= 0 && i < offset; i = source.indexOf('\n', i + 1)) n++;
  return n;
}

/** The text nodes under root in document order, with where each starts in their joined text. */
function textNodes(root: Node): { nodes: Text[]; starts: number[]; text: string } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  const starts: number[] = [];
  let text = '';
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push(n as Text);
    starts.push(text.length);
    text += (n as Text).data;
  }
  return { nodes, starts, text };
}

/**
 * The rendered new block with the words that changed against the rendered old block: added words in <ins>, removed ones
 * struck out in <del> where they stood. null when the texts cannot be matched word by word (too different, too long,
 * a diagram whose source must stay as it is): then the block is only marked as a whole.
 */
export function markWords(newHtml: string, oldHtml: string): string | null {
  const fresh = document.createElement('template');
  fresh.innerHTML = newHtml;
  if (fresh.content.querySelector(`pre.${MERMAID_CLASS}`)) return null;
  const before = document.createElement('template');
  before.innerHTML = oldHtml;
  const { nodes, starts, text } = textNodes(fresh.content);
  const diff = wordDiff(textNodes(before.content).text, text);
  if (!diff || !nodes.length) return null;
  const oldText = textNodes(before.content).text;

  type Edit = { at: number; end: number; removed: string | null };
  const edits: Edit[] = [
    ...diff.new.map((r) => ({ at: r.start, end: r.end, removed: null })),
    ...diff.old.map((r, i) => ({ at: diff.at[i], end: diff.at[i], removed: oldText.slice(r.start, r.end) })),
  ];
  // from the end, so the positions before an edit stay valid; at the same place the removed text comes first
  edits.sort((a, b) => b.at - a.at || (a.removed == null ? -1 : 1));
  const nodeAt = (pos: number, after: boolean) => {
    for (let k = nodes.length - 1; k >= 0; k--) {
      if (after ? starts[k] < pos : starts[k] <= pos) return k;
    }
    return 0;
  };
  for (const edit of edits) {
    if (edit.removed != null) {
      const k = nodeAt(edit.at, false);
      const rest = nodes[k].splitText(Math.min(edit.at - starts[k], nodes[k].data.length));
      const del = document.createElement('del');
      del.className = 'md-del';
      del.textContent = edit.removed;
      rest.parentNode!.insertBefore(del, rest);
      // a word follows: keep them apart, unless it replaces the removed text (then old and new stand side by side)
      if (edit.at < text.length && !diff.new.some((r) => r.start === edit.at)) {
        rest.parentNode!.insertBefore(document.createTextNode(' '), rest);
      }
      continue;
    }
    // an added range may run over several text nodes (bold, links): each piece gets its own mark
    for (let k = nodeAt(edit.end, true); k >= 0 && starts[k] + nodes[k].data.length > edit.at; k--) {
      const node = nodes[k];
      const from = Math.max(0, edit.at - starts[k]);
      const to = Math.min(node.data.length, edit.end - starts[k]);
      if (to <= from || node.data.slice(from, to).trim() === '') continue;
      const piece = node.splitText(from);
      piece.splitText(to - from);
      const ins = document.createElement('ins');
      ins.className = 'md-ins';
      piece.parentNode!.insertBefore(ins, piece);
      ins.appendChild(piece);
    }
  }
  return fresh.innerHTML;
}

/** Is the element wholly inside the window (and inside every scrolling parent)? */
function fullyVisible(element: HTMLElement): boolean {
  const box = element.getBoundingClientRect();
  if (box.top < 0 || box.bottom > window.innerHeight) return false;
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (/(auto|scroll)/.test(style.overflowY)) {
      const view = parent.getBoundingClientRect();
      if (box.top < view.top || box.bottom > view.bottom) return false;
    }
  }
  return true;
}

/** Does the change contain one of the changed lines (new or old line numbers) of a block? */
export function touches(chunk: MdChunk, focus: { newLines: ReadonlySet<number>; oldLines: ReadonlySet<number> }): boolean {
  return chunk.lines.some((l) =>
    l.type !== 'ctx' && ((l.newLine != null && focus.newLines.has(l.newLine)) || (l.oldLine != null && focus.oldLines.has(l.oldLine))));
}

/** Where a change is in the file: its first new line, else its first old line. */
export function changeTarget(lines: DisplayLine[]): { line: number; old: boolean } | null {
  const added = lines.find((l) => l.type === 'add' && l.newLine != null) ?? lines.find((l) => l.type !== 'del' && l.newLine != null);
  if (added) return { line: added.newLine!, old: false };
  const removed = lines.find((l) => l.oldLine != null);
  return removed ? { line: removed.oldLine!, old: true } : null;
}

/** A Markdown file as GitHub and GitLab show it, with its changes marked; a click on a change shows its diff. */
@Component({
  selector: 'app-markdown-diff',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  template: `
    <div class="md md-diff">
      @for (chunk of chunks(); track $index) {
        @if (chunk.kind === 'same') {
          <div class="md-part" [innerHTML]="chunk.html"></div>
        } @else {
          <div class="md-change" [class]="'md-' + chunk.kind" [class.open]="open().has($index)" [class.md-focus]="focused(chunk)"
               role="button" tabindex="0" [attr.aria-expanded]="open().has($index)"
               [title]="t('Klick zeigt die Änderung im Markdown')"
               (click)="toggle($index, $event)" (keydown.enter)="toggle($index, $event)">
            @if (chunk.kind === 'removed') {
              <div class="md-removed-label">{{ removedLabel(chunk) }}</div>
            } @else {
              <div class="md-part" [innerHTML]="chunk.html"></div>
            }
          </div>
          @if (open().has($index)) {
            <div class="md-source" [attr.data-source]="$index">
              <div class="md-source-head">
                <span>{{ t('Änderung im Markdown') }}</span>
                <span class="spacer"></span>
                @if (target(chunk); as at) {
                  <button type="button" class="link" (click)="jump.emit(at)">{{ t('Bei den Änderungen zeigen') }}</button>
                }
                <button type="button" class="link" (click)="toggle($index)">{{ t('Schliessen') }}</button>
              </div>
              <div class="md-source-lines">
                @for (row of sourceRows(chunk); track $index) {
                  <div class="md-src-row" [class]="'t-' + row.type">
                    <span class="num">{{ row.oldLine ?? '' }}</span>
                    <span class="num">{{ row.newLine ?? '' }}</span>
                    <span class="sign">{{ row.type === 'add' ? '+' : row.type === 'del' ? '−' : ' ' }}</span>
                    <span class="code" [innerHTML]="row.html"></span>
                  </div>
                }
              </div>
            </div>
          }
        }
      }
    </div>
  `,
  styles: [MARKDOWN_STYLES, `
    app-markdown-diff { display: block; min-width: 0; }
    .md-diff .md-part > :first-child { margin-top: 0; }
    .md-diff > .md-part:last-child > :last-child { margin-bottom: 0; }
    .md-change {
      margin: 0 0 10px -14px; padding: 4px 10px 4px 11px; border-left: 3px solid transparent; border-radius: 0 4px 4px 0;
      cursor: pointer;
    }
    .md-change .md-part > :last-child { margin-bottom: 0; }
    .md-change:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .md-added { border-left-color: var(--add-fg); background: var(--add-bg); }
    .md-added:hover, .md-added.open { background: var(--add-word); }
    .md-changed { border-left-color: var(--accent); background: var(--bg-panel-2); }
    .md-changed:hover, .md-changed.open { background: var(--bg-hover); }
    .md-removed { border-left-color: var(--del-fg); background: var(--del-bg); padding-top: 2px; padding-bottom: 2px; }
    .md-removed:hover, .md-removed.open { background: var(--del-word); }
    .md-removed-label { font-size: 12px; color: var(--del-fg); }
    .md-change.md-focus { outline: 2px solid var(--accent); outline-offset: 1px; }
    .md ins.md-ins { text-decoration: none; background: var(--add-word); border-radius: 2px; }
    .md del.md-del { color: var(--fg-muted); background: var(--del-word); border-radius: 2px; }
    .md-source {
      margin: -6px 0 14px -14px; border: 1px solid var(--border); border-radius: 6px; overflow: hidden;
      background: var(--bg-editor); font-size: 12px;
    }
    .md-source-head { display: flex; align-items: center; gap: 12px; padding: 5px 10px; color: var(--fg-muted);
      border-bottom: 1px solid var(--border); background: var(--bg-panel-2); }
    .md-source-head .spacer { flex: 1; }
    .md-source-head .link { border: none; background: none; padding: 0; color: var(--accent-fg); cursor: pointer; font: inherit; }
    .md-source-head .link:hover { text-decoration: underline; }
    .md-source-lines { overflow-x: auto; padding: 4px 0; font-family: var(--font-code); font-size: var(--code-size); line-height: 1.5; }
    .md-src-row { display: flex; min-width: fit-content; }
    .md-src-row.t-add { background: var(--add-bg); }
    .md-src-row.t-del { background: var(--del-bg); }
    .md-src-row .num { flex: 0 0 4ch; padding-right: 8px; text-align: right; color: var(--gutter-fg); user-select: none; }
    .md-src-row .sign { flex: 0 0 2ch; color: var(--fg-muted); user-select: none; }
    .md-src-row.t-add .sign { color: var(--add-fg); }
    .md-src-row.t-del .sign { color: var(--del-fg); }
    .md-src-row .code { white-space: pre; color: var(--code-fg); padding-right: 12px; }
  `],
})
export class MarkdownDiff {
  /** the lines of the whole file */
  readonly lines = input.required<DisplayLine[]>();
  /** The changes of one block (its new and old lines): highlighted, and the preview scrolls to the first of them. */
  readonly focus = input<{ newLines: ReadonlySet<number>; oldLines: ReadonlySet<number> } | null>(null);
  /** show a change at its place among the changes */
  readonly jump = output<{ line: number; old: boolean }>();

  protected readonly t = t;
  protected readonly chunks = computed(() => markdownChunks(this.lines()));
  /** the changes whose diff is open (by index; closed again when the file changes) */
  protected readonly open = signal<ReadonlySet<number>>(new Set());
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private shownFor: MdChunk[] | null = null;

  constructor() {
    afterRenderEffect(() => {
      const chunks = this.chunks();
      if (this.shownFor !== chunks) {
        if (this.shownFor) this.open.set(new Set());
        this.shownFor = chunks;
      }
      void renderMermaid(this.host.nativeElement, theme() === 'dark');
    });
    // the preview of a block: its own changes in view, inside the preview (the page does not move)
    afterRenderEffect(() => {
      if (!this.focus() || this.scrolledTo === this.chunks()) return;
      this.scrolledTo = this.chunks();
      const first = this.host.nativeElement.querySelector<HTMLElement>('.md-focus');
      const box = this.host.nativeElement.closest<HTMLElement>('.md-scroll');
      if (first && box) {
        box.scrollTop += first.getBoundingClientRect().top - box.getBoundingClientRect().top - 24;
      }
    });
  }

  private scrolledTo: MdChunk[] | null = null;

  /** Is the change one of the block the preview was opened for? */
  protected focused(chunk: MdChunk): boolean {
    const focus = this.focus();
    return !!focus && touches(chunk, focus);
  }

  protected toggle(index: number, event?: Event): void {
    // a link in the block stays a link; selecting text is no click
    const target = event?.target as HTMLElement | undefined;
    if (target?.closest('a') || (event?.type === 'click' && (window.getSelection()?.toString() ?? '') !== '')) return;
    event?.preventDefault();
    const next = new Set(this.open());
    const opening = !next.delete(index);
    if (opening) next.add(index);
    this.open.set(next);
    if (opening) {
      // the diff opens below the change: when it is out of view, move the view to it
      afterNextRender(() => {
        const diff = this.host.nativeElement.querySelector<HTMLElement>(`.md-source[data-source="${index}"]`);
        if (diff && !fullyVisible(diff)) {
          diff.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }, { injector: this.injector });
    }
  }

  protected removedLabel(chunk: MdChunk): string {
    const n = chunk.lines.filter((l) => l.type === 'del').length;
    return n === 1 ? t('1 Zeile entfernt') : t('{n} Zeilen entfernt', { n });
  }

  protected target(chunk: MdChunk): { line: number; old: boolean } | null {
    return changeTarget(chunk.lines);
  }

  protected sourceRows(chunk: MdChunk): (DisplayLine & { html: string })[] {
    const html = highlightLines(chunk.lines, 'markdown');
    return chunk.lines.map((l, i) => ({ ...l, html: html[i] }));
  }
}
