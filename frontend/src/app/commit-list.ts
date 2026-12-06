import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Commit } from './api';
import { FindingChip, commitChips } from './commit-findings';
import { Icon } from './icon';
import { locale, serverText, t } from './i18n';
import { ReviewStore, SINCE_REVIEW } from './review.store';

interface Row {
  commit: Commit;
  no: number;
  lines: number;
  progress: { ok: number; total: number };
  /** merge commit that carries the changes of this side-branch commit */
  via: Commit | null;
  /** Commit-Bezug der Tests: «Fix ohne Test», «passt Erwartungen an», «Logik ohne Test» */
  chips: FindingChip[];
  /** came after the last review (see ReviewStore.newCommits) */
  isNew: boolean;
}

/**
 * The commits of the PR (oldest first). Clicking one shows only its changes in all views; several can be shown
 * together (checkbox, Ctrl/Cmd + click, Shift + click for a range). The ✓ marks all lines of a commit. Chips name what the order of the commits says about the tests (Commit-Bezug). Used in the review
 * tool window and on the overview.
 */
@Component({
  selector: 'app-commit-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    @let c = store.commits();
    @if (!c) {
      <p class="note">@if (store.commitsLoading()) {<span class="spinner"></span> {{ t('Lade Commits …') }}} @else {{{ t('Keine Commits geladen.') }}}</p>
    } @else if (c.error && !c.commits.length) {
      <p class="note err">{{ t('Commits nicht verfügbar: {error}', { error: serverText(c.error) }) }}
        <a href="javascript:void 0" (click)="store.loadCommits()">{{ t('Erneut versuchen') }}</a></p>
    } @else {
      <div class="list" role="listbox" aria-multiselectable="true" [class.compact]="compact()" [class.multi]="store.commitSelection().length > 1">
        <div class="row all" role="option" [class.selected]="!store.commitFilter()" (click)="store.setCommitFilter(null)"
             [title]="t('Alle Änderungen des Pull Requests zeigen')">
          <app-icon name="layers" [size]="14" class="ico" />
          <span class="title">{{ t('Alle Commits') }}</span>
          @if (store.activeCommits().length > 1) {
            <span class="meta">{{ t('{n} von {total} gewählt', { n: store.activeCommits().length, total: c.commits.length }) }}</span>
          } @else {
            <span class="meta">{{ c.commits.length }}</span>
          }
        </div>
        @if (store.sinceReview().size) {
          @let sp = store.sinceReviewProgress();
          <div class="row all since" role="option" [class.selected]="store.commitFilter() === since" [class.done]="sp.total > 0 && sp.ok === sp.total"
               (click)="store.setCommitFilter(store.commitFilter() === since ? null : since)" [title]="sinceTooltip()">
            <app-icon name="refresh" [size]="14" class="ico" />
            <span class="title">{{ t('Neu seit letztem Review') }}</span>
            @if (sp.total > 0 && sp.ok === sp.total) {
              <app-icon name="checkAll" [size]="13" class="okicon" />
            } @else {
              <span class="cnt">{{ sp.ok }}/{{ sp.total }}</span>
            }
            @if (sp.total > 0) {
              <button type="button" class="mark" (click)="markSince($event)"
                      [title]="sp.ok === sp.total ? t('Markierung entfernen') : t('Alle neuen und geänderten Zeilen als ok markieren')">
                <app-icon name="check" [size]="12" />
              </button>
            }
          </div>
        }
        @for (r of rows(); track r.commit.sha) {
          @let p = r.progress;
          @let on = store.isCommitSelected(r.commit.sha);
          <div class="row" role="option" [attr.aria-selected]="on" [class.selected]="on" [class.empty]="r.lines === 0"
               [class.done]="p.total > 0 && p.ok === p.total" (click)="pick(r, $event)" [title]="tooltip(r)">
            <button type="button" class="pick" role="checkbox" [attr.aria-checked]="on" [class.on]="on" [disabled]="r.lines === 0"
                    (click)="toggle(r, $event)" [title]="on ? t('Aus der Auswahl nehmen') : t('Zur Auswahl hinzufügen: mehrere Commits zusammen zeigen')">
              @if (on) {
                <app-icon name="check" [size]="10" />
              }
            </button>
            <span class="no">{{ r.no }}</span>
            <span class="sha">{{ r.commit.sha.substring(0, 7) }}</span>
            @if (r.isNew) {
              <span class="new" [title]="t('Nach deinem letzten Review dazugekommen')">{{ t('neu') }}</span>
            }
            <span class="body">
              <span class="title">{{ r.commit.title }}</span>
              @if (!compact()) {
                <span class="meta">
                  {{ r.commit.author ?? r.commit.authorLogin ?? '?' }} · {{ date(r.commit.date) }}
                  · <span class="add">+{{ r.commit.additions }}</span> <span class="del">−{{ r.commit.deletions }}</span>
                  · {{ t(r.commit.files.length === 1 ? '{n} Datei' : '{n} Dateien', { n: r.commit.files.length }) }}
                  @if (r.via) {
                    · {{ t('via Merge {sha}', { sha: r.via.sha.substring(0, 7) }) }}
                  } @else if (r.lines === 0) {
                    · {{ t('nichts mehr im Diff') }}
                  }
                </span>
              } @else if (r.via) {
                <span class="meta">via {{ r.via.sha.substring(0, 7) }}</span>
              }
              @if (r.chips.length) {
                <span class="chips">
                  @for (chip of r.chips; track chip.kind) {
                    <span class="fchip" [class.warn]="chip.warn" [title]="chip.title">
                      @if (chip.warn) {
                        <app-icon name="warning" [size]="10" />
                      }
                      {{ chip.label }}
                    </span>
                  }
                </span>
              }
            </span>
            @if (p.total > 0) {
              @if (p.ok === p.total) {
                <app-icon name="checkAll" [size]="13" class="okicon" />
              } @else {
                <span class="cnt">{{ p.ok }}/{{ p.total }}</span>
              }
              <button type="button" class="mark" (click)="mark(r, $event)"
                      [title]="p.ok === p.total ? t('Markierung entfernen') : t('Alle Zeilen dieses Commits als ok markieren')">
                <app-icon name="check" [size]="12" />
              </button>
            }
            @if (r.commit.url) {
              <a class="mark" [href]="r.commit.url" target="_blank" rel="noopener" (click)="$event.stopPropagation()"
                 [title]="t('Auf {host} öffnen', { host: store.provider().label })"><app-icon name="external" [size]="12" /></a>
            }
          </div>
        }
      </div>
      @if (c.error) {
        <p class="note err">{{ t('Nicht aktualisiert: {error}', { error: serverText(c.error) }) }}</p>
      }
    }
  `,
  styles: `
    :host { display: block; }
    .note { margin: 10px 14px; color: var(--fg-muted); font-size: 12px; display: flex; align-items: center; gap: 6px; }
    .note.err { color: var(--del-fg); display: block; }
    .list { display: flex; flex-direction: column; padding: 4px 0; }
    .row {
      display: flex; align-items: center; gap: 7px; min-height: 26px; margin: 0 6px; padding: 3px 8px;
      border-radius: 5px; cursor: pointer; font-size: 12.5px;
    }
    .list:not(.compact) .row { min-height: 40px; }
    .row:hover { background: var(--bg-hover); }
    .row.selected { background: var(--bg-selected); }
    .row.empty { opacity: 0.55; }
    .row.done .title { color: var(--fg-muted); }
    .row.all { font-weight: 600; }
    .row.all .title { flex: 1; }
    .row.since { font-weight: 500; }
    .new {
      flex: none; padding: 0 5px; border-radius: 7px; font-size: 10px; font-weight: 600; line-height: 14px;
      color: var(--accent-fg); background: var(--bg-selected-soft);
    }
    .ico { color: var(--fg-muted); }
    .no {
      display: inline-grid; place-items: center; min-width: 18px; height: 18px; padding: 0 4px; border-radius: 9px;
      background: var(--bg-hover); color: var(--fg-muted); font-size: 10.5px; font-weight: 600; flex: none;
    }
    .row.selected .no { background: var(--accent); color: var(--fg); }
    /* checkbox of the multi-selection: shows on hover, and on every row once several commits are selected */
    .pick {
      display: inline-grid; place-items: center; width: 14px; height: 14px; padding: 0; flex: none; cursor: pointer;
      border: 1px solid var(--border-strong); border-radius: 3px; background: none; color: var(--fg); opacity: 0;
    }
    .pick.on { background: var(--accent); border-color: var(--accent); }
    .pick:disabled { cursor: default; }
    .row:hover .pick:not(:disabled), .pick:focus-visible, .multi .pick, .pick.on { opacity: 1; }
    .multi .pick:disabled { opacity: 0.35; }
    .sha { font-family: var(--font-code); font-size: 11.5px; color: var(--accent-fg); flex: none; }
    .body { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .compact .body { flex-direction: row; gap: 8px; align-items: baseline; }
    .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fg); }
    .meta { color: var(--fg-dim); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .compact .meta { flex: none; }
    .add { color: var(--add-fg); }
    .del { color: var(--del-fg); }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
    .compact .chips { margin-top: 0; flex-wrap: nowrap; flex: none; }
    .fchip {
      display: inline-flex; align-items: center; gap: 3px; height: 15px; padding: 0 6px; border-radius: 8px;
      border: 1px solid var(--border-strong); color: var(--fg-muted); font-size: 10px; font-weight: 500; white-space: nowrap;
    }
    .fchip.warn {
      border-color: color-mix(in srgb, var(--warn) 50%, transparent); color: var(--warn);
      background: color-mix(in srgb, var(--warn) 8%, transparent);
    }
    .cnt { font-size: 11px; color: var(--fg-muted); font-variant-numeric: tabular-nums; flex: none; }
    .okicon { color: var(--ok-all-fg); }
    .mark {
      display: inline-grid; place-items: center; width: 20px; height: 20px; border: 0; border-radius: 4px;
      background: none; color: var(--fg-muted); cursor: pointer; opacity: 0; flex: none;
    }
    .row:hover .mark { opacity: 1; }
    .mark:hover { background: var(--bg-selected-soft); color: var(--fg); }
  `,
})
export class CommitList {
  protected readonly store = inject(ReviewStore);
  protected readonly t = t;
  protected readonly serverText = serverText;
  /** one line per commit (tool window); otherwise with statistics */
  readonly compact = input(false);

  protected readonly rows = computed<Row[]>(() => {
    const c = this.store.commits();
    const bySha = this.store.commitBySha();
    const counts = this.store.commitLineCount();
    const findings = this.store.commitFindings();
    const fresh = this.store.newCommits();
    return (c?.commits ?? []).map((commit, i) => {
      const via = c?.mergedVia?.[commit.sha];
      return {
        commit,
        no: i + 1,
        lines: counts.get(commit.sha) ?? 0,
        progress: this.store.commitProgress(commit.sha),
        via: via ? bySha.get(via) ?? null : null,
        chips: commitChips(findings, commit.sha),
        isNew: fresh.has(commit.sha),
      };
    }).reverse(); // newest first, as in a git log; the numbers stay in the order of the commits
  });

  protected readonly since = SINCE_REVIEW;

  protected sinceTooltip(): string {
    const r = this.store.reloadInfo();
    return r
      ? t('Zeilen, die seit deinem Review-Stand {sha} neu sind oder sich geändert haben (und noch offene von früheren Neuladungen). {kept} Markierungen wurden übernommen, {dropped} verworfen.',
        { sha: r.fromHeadSha.substring(0, 7), kept: r.kept, dropped: r.dropped })
      : '';
  }

  protected markSince(event: Event): void {
    event.stopPropagation();
    this.store.toggle(this.store.sinceReviewLines(), 'since-review');
  }

  /**
   * Click: only this commit (again: all). Ctrl/Cmd + click adds it to the selection or takes it out, Shift + click
   * selects the range from the commit picked last.
   */
  protected pick(r: Row, event?: MouseEvent): void {
    if (r.via && r.lines === 0) {
      this.store.setCommitFilter(r.via.sha);
      this.store.notify(t('Die Änderungen von {sha} stecken im Merge-Commit {merge}', { sha: r.commit.sha.substring(0, 7), merge: r.via.sha.substring(0, 7) }));
      return;
    }
    if (event?.shiftKey) {
      // the browser would select the text between the two rows
      getSelection()?.removeAllRanges();
      this.store.selectCommitsTo(r.commit.sha);
    } else if (event?.ctrlKey || event?.metaKey) {
      this.store.toggleCommit(r.commit.sha);
    } else {
      this.store.setCommitFilter(this.store.activeCommit()?.sha === r.commit.sha ? null : r.commit.sha);
    }
  }

  /** The checkbox of a row: in or out of the selection, the others stay. */
  protected toggle(r: Row, event: Event): void {
    event.stopPropagation();
    this.store.toggleCommit(r.commit.sha);
  }

  protected mark(r: Row, event: Event): void {
    event.stopPropagation();
    this.store.toggle(this.store.commitLines(r.commit.sha), `commit:${r.commit.sha.substring(0, 12)}`);
  }

  protected tooltip(r: Row): string {
    const parts = [r.commit.message.trim(), '', `${r.commit.sha}`, `${r.commit.author ?? ''} · ${this.date(r.commit.date)}`];
    if (r.lines === 0 && !r.via) {
      parts.push('', t('Keine Änderung dieses Commits ist im Diff des Pull Requests sichtbar (später überschrieben oder zurückgenommen).'));
    }
    if (r.via) {
      parts.push('', t('Kommt über den Merge-Commit {sha} in den Branch; seine Zeilen sind dort zugeordnet.', { sha: r.via.sha.substring(0, 7) }));
    }
    return parts.join('\n');
  }

  protected date(iso: string | null): string {
    return iso ? new Date(iso).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' }) : '';
  }
}
