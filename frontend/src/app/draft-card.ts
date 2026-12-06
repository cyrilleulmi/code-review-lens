import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import type { Draft } from './api';
import { CommentEditor, CommentSubmit } from './comment-editor';
import { rangeLabel } from './comment-range';
import { t } from './i18n';
import { Icon } from './icon';
import { Markdown } from './markdown';
import { ReviewStore } from './review.store';

/**
 * A comment not yet published: marked "Entwurf", its text as it will look, and buttons to change or delete it. It
 * goes out with all other drafts ("Alle veröffentlichen" on the overview and in the toolbar).
 */
@Component({
  selector: 'app-draft-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommentEditor, Icon, Markdown],
  template: `
    @let d = draft();
    <div class="meta">
      <span class="tag"><app-icon name="comment" [size]="11" /> {{ t('Entwurf') }}</span>
      @if (range(); as r) {
        <span>{{ r }}</span>
      }
      <span class="note">{{ t('nur hier sichtbar, bis du veröffentlichst') }}</span>
    </div>
    @if (editing()) {
      <app-comment-editor [initial]="d.comment.body" [draftLabel]="t('Speichern')" [publishLabel]="null" [busy]="busy()"
                          (submitted)="save($event)" (cancelled)="editing.set(false)" />
    } @else {
      <app-markdown [text]="d.comment.body" [breaks]="true" />
      <div class="actions">
        <button type="button" class="link" (click)="editing.set(true)">{{ t('Bearbeiten') }}</button>
        <button type="button" class="link" (click)="store.deleteDraft(d.id)">{{ t('Löschen') }}</button>
      </div>
    }
  `,
  styles: `
    :host {
      display: flex; flex-direction: column; gap: 4px; padding: 6px 8px;
      border: 1px dashed var(--warn); border-radius: 6px; background: var(--bg-panel-2); font-size: 13px;
    }
    .meta { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--fg-muted); }
    .tag { display: inline-flex; align-items: center; gap: 4px; color: var(--warn); font-weight: 600; }
    .note { color: var(--fg-dim); }
    .actions { display: flex; gap: 14px; }
    .link { padding: 0; border: 0; background: none; color: var(--accent-fg); font: inherit; font-size: 12px; cursor: pointer; }
  `,
})
export class DraftCard {
  protected readonly store = inject(ReviewStore);
  protected readonly t = t;
  readonly draft = input.required<Draft>();
  protected readonly editing = signal(false);
  protected readonly busy = signal(false);

  protected range(): string | null {
    return rangeLabel(this.draft().comment);
  }

  protected save(e: CommentSubmit): void {
    this.busy.set(true);
    this.store.updateDraft(this.draft().id, e.body, (ok) => {
      this.busy.set(false);
      if (ok) this.editing.set(false);
    });
  }
}
