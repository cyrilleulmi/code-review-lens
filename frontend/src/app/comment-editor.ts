import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject, input, output, signal, viewChild } from '@angular/core';
import { t } from './i18n';
import { Markdown } from './markdown';

/** What the editor asks for: keep the text as a draft, or publish it at once. */
export interface CommentSubmit {
  body: string;
  now: boolean;
}

/** Highest the text field grows to before it scrolls (px). */
const MAX_HEIGHT = 360;

/**
 * The text field for a comment: grows with its text, shows the Markdown as it will look ("Vorschau"), keeps the
 * comment as a draft (Ctrl+Enter, the default) or publishes it at once (Ctrl+Shift+Enter). Esc cancels.
 * Used for inline comments, replies, general comments and to change a draft.
 */
@Component({
  selector: 'app-comment-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Markdown],
  template: `
    @if (label()) {
      <div class="label">{{ label() }}</div>
    }
    @if (previewing()) {
      <div class="preview">
        @if (text().trim()) {
          <app-markdown [text]="text()" [breaks]="true" />
        } @else {
          <span class="nothing">{{ t('Nichts zu zeigen') }}</span>
        }
      </div>
    } @else {
      <textarea #area rows="3" [placeholder]="placeholder()" [value]="text()" (input)="input($event)" (keydown)="keydown($event)"></textarea>
    }
    <div class="actions">
      <button type="button" class="link" (click)="previewing.set(!previewing())" [attr.aria-pressed]="previewing()">
        {{ previewing() ? t('Bearbeiten') : t('Vorschau') }}</button>
      <span class="hint">{{ t('Markdown') }}</span>
      <span class="spacer"></span>
      @if (cancelable()) {
        <button type="button" class="btn" (click)="cancelled.emit()">{{ t('Abbrechen') }}</button>
      }
      @if (publishLabel()) {
        <button type="button" class="btn" [class.primary]="!draftLabel()" [disabled]="busy() || !text().trim()" (click)="send(true)"
                [title]="draftLabel() ? t('Sofort auf {host} veröffentlichen (Ctrl+Shift+Enter)', { host: host() }) : t('Ctrl+Enter')">
          {{ publishLabel() }}</button>
      }
      @if (draftLabel()) {
        <button type="button" class="btn primary" [disabled]="busy() || !text().trim()" (click)="send(false)"
                [title]="t('Nur hier speichern, mit den anderen Entwürfen veröffentlichen (Ctrl+Enter)')">{{ draftLabel() }}</button>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 6px; }
    .label { font-size: 12px; color: var(--fg-muted); }
    textarea {
      width: 100%; min-height: 64px; max-height: ${MAX_HEIGHT}px; box-sizing: border-box; resize: vertical;
      padding: 6px 8px; border: 1px solid var(--border-strong); border-radius: 6px;
      background: var(--bg-editor); color: var(--fg); font: inherit; font-size: 13px; line-height: 1.5;
    }
    textarea:focus { outline: none; border-color: var(--accent); }
    .preview { min-height: 64px; padding: 6px 8px; border: 1px dashed var(--border-strong); border-radius: 6px; }
    .nothing { color: var(--fg-dim); font-size: 12.5px; }
    .actions { display: flex; align-items: center; gap: 8px; }
    .spacer { flex: 1; }
    .hint { color: var(--fg-dim); font-size: 11.5px; }
    .link { padding: 0; border: 0; background: none; color: var(--accent-fg); font: inherit; font-size: 12px; cursor: pointer; }
  `,
})
export class CommentEditor {
  protected readonly t = t;
  /** text to start with (changing a draft) */
  readonly initial = input('');
  readonly placeholder = input('');
  /** shown above the field, e.g. the lines the comment is about */
  readonly label = input<string | null>(null);
  /** button that keeps the comment as a draft; null: none (changing a draft) */
  readonly draftLabel = input<string | null>(t('Als Entwurf'));
  /** button that publishes it at once; null: none */
  readonly publishLabel = input<string | null>(t('Sofort veröffentlichen'));
  readonly host = input('');
  readonly busy = input(false);
  readonly cancelable = input(true);
  readonly submitted = output<CommentSubmit>();
  readonly cancelled = output<void>();

  protected readonly text = signal('');
  protected readonly previewing = signal(false);
  private readonly area = viewChild<ElementRef<HTMLTextAreaElement>>('area');

  constructor() {
    afterNextRender(() => {
      this.text.set(this.initial());
      const el = this.area()?.nativeElement;
      if (el) {
        el.value = this.initial();
        this.grow(el);
        el.focus();
      }
    });
  }

  /** Empties the field (after the comment went out). */
  clear(): void {
    this.text.set('');
    this.previewing.set(false);
    const el = this.area()?.nativeElement;
    if (el) {
      el.value = '';
      el.style.height = '';
    }
  }

  protected input(event: Event): void {
    const el = event.target as HTMLTextAreaElement;
    this.text.set(el.value);
    this.grow(el);
  }

  /** The field grows with its text, up to MAX_HEIGHT. */
  private grow(el: HTMLTextAreaElement): void {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, MAX_HEIGHT)}px`;
  }

  protected keydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      // Ctrl+Enter: the main button (draft where there is one), with Shift: publish at once
      this.send(event.shiftKey ? !!this.publishLabel() : !this.draftLabel());
    } else if (event.key === 'Escape' && this.cancelable()) {
      event.preventDefault();
      this.cancelled.emit();
    }
  }

  protected send(now: boolean): void {
    const body = this.text().trim();
    if (body && !this.busy()) {
      this.submitted.emit({ body, now });
    }
  }
}
