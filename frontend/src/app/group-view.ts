import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, effect, inject, input, linkedSignal, signal, untracked } from '@angular/core';
import { DisplayLine } from './api';
import { CaseMatrixOverview } from './case-matrix';
import { CodeBlock, flashLine } from './code-block';
import { isMarkdown } from './markdown';
import { MarkdownDiff } from './markdown-diff';
import { CoverageOverview } from './coverage-overview';
import { RuleCheckOverview } from './rule-check-overview';
import { Icon } from './icon';
import { serverText, t } from './i18n';
import { MockWarnings } from './mock-warnings';
import { ReviewStore, Slot } from './review.store';
import { acceptLevel } from './accept-boxes';
import { SpecLineTarget, SpecOverview } from './spec-overview';
import { TestOverview } from './test-overview';

/** A list of code blocks: a category, a group (e.g. "Übersetzungen") or a file. */
@Component({
  selector: 'app-group-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CaseMatrixOverview, CodeBlock, CoverageOverview, Icon, MarkdownDiff, MockWarnings, RuleCheckOverview, SpecOverview, TestOverview],
  template: `
    <div class="view-head">
      <app-icon [name]="icon()" [size]="18" />
      <div class="titles">
        <h1>{{ title() }}</h1>
        @if (description()) {
          <p>{{ description() }}</p>
        }
      </div>
      <span class="spacer"></span>
      @if (markdownPath()) {
        <div class="seg-switch" role="group" [attr.aria-label]="t('Darstellung')">
          <button type="button" [class.on]="preview()" [attr.aria-pressed]="preview()" (click)="store.setMarkdownView('preview')"
                  [title]="t('Markdown so zeigen, wie GitHub und GitLab es darstellen (mit Mermaid-Diagrammen)')">{{ t('Vorschau') }}</button>
          <button type="button" [class.on]="!preview()" [attr.aria-pressed]="!preview()" (click)="store.setMarkdownView('changes')"
                  [title]="t('Geänderte Zeilen zeigen, zum Abhaken')">{{ t('Änderungen') }}</button>
        </div>
      }
      <span class="progress-text" [title]="fileView() ? t('Eine Zeile zählt, wenn sie an allen ihren Orten ok ist') : ''">
        {{ t('{ok}/{total} Zeilen ok', { ok: progress().ok, total: progress().total }) }}</span>
      @if (!fileView()) {
        <button type="button" class="btn" [class.success]="level() !== 'open'" [class.acc-all]="level() === 'all'" (click)="markAll()">
          <app-icon [name]="level() === 'all' ? 'checkAll' : 'check'" [size]="14" /> {{ t('Alles als ok markieren') }}
        </button>
      }
      @if (fileView() || progress().multi > 0) {
        <button type="button" class="btn everywhere" [class.success]="level() === 'all'" (click)="markAllEverywhere()"
                [title]="level() === 'all' && !fileView() ? t('An den anderen Orten wieder zurücknehmen') : t('Markiert die Zeilen an allen Orten, an denen sie vorkommen')">
          <app-icon name="checkAll" [size]="14" /> {{ t('Alles überall als ok markieren') }}
        </button>
      }
    </div>
    @if (details(); as d) {
      <details class="cat-details">
        <summary>{{ t('Wie entsteht diese Kategorie?') }}</summary>
        @if (d.builds) {
          <p><b>{{ t('Aufbau:') }}</b> {{ serverText(d.builds) }}</p>
        }
        @if (d.divides) {
          <p><b>{{ t('Unterteilung:') }}</b> {{ serverText(d.divides) }}</p>
        }
      </details>
    }
    @if (slots().length === 0) {
      <p class="empty">{{ t('Keine Änderungen in dieser Auswahl.') }}</p>
    }
    @if (coverage() && store.bundle()?.analysis?.specs?.length && stepIndex() === null) {
      <app-spec-overview (segmentClick)="openRef($event)" (lineClick)="openLine($event)" />
    }
    @if (coverage() && store.bundle()?.analysis?.caseMatrices?.length && stepIndex() === null) {
      <app-case-matrix (segmentClick)="openRef($event)" />
    }
    @if (coverage() && store.bundle()?.analysis?.coverage && stepIndex() === null) {
      <app-coverage-overview (testClick)="openRef($event)" (lineClick)="openLine($event)" />
    }
    @if (coverage() && store.bundle()?.analysis?.ruleChecks && stepIndex() === null) {
      <app-rule-check-overview (testClick)="openRef($event)" (lineClick)="openLine($event)" />
    }
    @if (coverage() && store.bundle()?.analysis?.mockWarnings?.length && stepIndex() === null) {
      <app-mock-warnings (lineClick)="openLine($event)" (segmentClick)="openRef($event)" />
    }
    @if (testIds().length && stepIndex() === null) {
      <app-test-overview [testIds]="testIds()" (testClick)="scrollTo($event)" />
    }
    @if (slots().length > 1) {
      <div class="focus-bar">
        @if (stepIndex() === null) {
          <button type="button" class="ftool" (click)="startSteps()" [title]="t('Immer nur einen Block zeigen, mit «Ok & weiter»')">
            <app-icon name="play" [size]="13" /> {{ t('Einzeln durchgehen') }}
          </button>
          <button type="button" class="ftool" (click)="store.setCollapsedAll(true)"><app-icon name="collapse" [size]="13" /> {{ t('Alle einklappen') }}</button>
          <button type="button" class="ftool" (click)="store.setCollapsedAll(false)"><app-icon name="expand" [size]="13" /> {{ t('Alle ausklappen') }}</button>
          <span class="spacer"></span>
          <span class="hint">{{ t('Klick auf einen Blocktitel klappt ihn ein oder aus') }}</span>
        } @else {
          @let i = stepIndex()!;
          <span class="step-info">{{ t('Block') }} <b>{{ i + 1 }}</b> {{ t('von') }} {{ slots().length }}</span>
          <button type="button" class="ftool" [disabled]="i === 0" (click)="step(-1)"><app-icon name="arrowLeft" [size]="13" /> {{ t('Zurück') }}</button>
          <button type="button" class="ftool primary" (click)="okAndNext()"><app-icon name="check" [size]="13" /> {{ t('Ok & weiter') }}</button>
          <button type="button" class="ftool" [disabled]="i === slots().length - 1" (click)="step(1)">{{ t('Weiter') }} <app-icon name="arrowRight" [size]="13" /></button>
          <span class="spacer"></span>
          <button type="button" class="ftool" (click)="stepIndex.set(null)"><app-icon name="close" [size]="13" /> {{ t('Beenden') }}</button>
        }
      </div>
    }
    @if (preview()) {
      @let lines = markdownLines();
      @if (lines === undefined) {
        <p class="empty">{{ t('Lade Datei …') }}</p>
      } @else if (lines === null) {
        <p class="empty">{{ t('Inhalt der Datei ist nicht verfügbar.') }}</p>
      } @else {
        <app-markdown-diff class="md-preview" [lines]="lines" (jump)="showInChanges($event)" />
      }
    } @else {
    <div class="blocks">
      @for (slot of shown(); track slot.segmentId + '@' + slot.place) {
        @if (store.segments().get(slot.segmentId); as seg) {
          <app-code-block [segment]="seg" [place]="slot.place" (refClick)="openRef($event)" />
        }
      }
    </div>
    }
  `,
  styles: `
    .blocks { display: flex; flex-direction: column; gap: 14px; padding-bottom: 40px; }
    .md-preview {
      max-width: 980px; margin-bottom: 40px; padding: 18px 26px;
      border: 1px solid var(--border); border-radius: 8px; background: var(--bg-editor);
    }
    .empty { color: var(--fg-muted); }
    .cat-details {
      margin: -6px 0 14px 30px;
      font-size: 12.5px;
      color: var(--fg-muted);
      max-width: 90ch;
    }
    .cat-details summary { cursor: pointer; color: var(--fg-dim); width: fit-content; }
    .cat-details summary:hover { color: var(--fg-muted); }
    .cat-details p { margin: 6px 0 0; line-height: 1.5; }
    .cat-details b { color: var(--fg); font-weight: 600; }
  `,
})
export class GroupView {
  protected readonly store = inject(ReviewStore);
  protected readonly t = t;
  protected readonly serverText = serverText;
  private readonly host = inject(ElementRef<HTMLElement>);

  readonly title = input.required<string>();
  readonly description = input<string | null>(null);
  /** How the category is composed and split into groups (the category's self-description). */
  readonly details = input<{ builds?: string | null; divides?: string | null } | null>(null);
  readonly icon = input('code');
  readonly slots = input.required<Slot[]>();
  readonly scope = input.required<string>();
  /** File view: marks apply to all places of a line. */
  readonly fileView = input(false);
  /** Show the Spec-Diff, the Fallmatrix, the coverage of the changed code and the mock warnings above the blocks (test category). */
  readonly coverage = input(false);

  protected readonly progress = computed(() => this.store.progressOf(this.slots()));
  /** Step-by-step mode: index of the only block shown, null = off. Reset when the content changes. */
  protected readonly stepIndex = linkedSignal<Slot[], number | null>({ source: () => this.slots(), computation: () => null });
  protected readonly shown = computed(() => {
    const i = this.stepIndex();
    return i == null ? this.slots() : this.slots().slice(i, i + 1);
  });
  /** open, accepted at the places shown (green) or at all places of the lines (blue) */
  protected readonly level = computed(() => acceptLevel(this.progress()));
  /** Test cases among the shown blocks (they get an overview of what they exercise). */
  protected readonly testIds = computed(() => {
    const tests = this.store.tests();
    return [...new Set(this.slots().map((s) => s.segmentId))].filter((id) => tests.has(id));
  });

  /** The Markdown file the file view shows, else null. */
  protected readonly markdownPath = computed(() => {
    const sel = this.store.selection();
    return this.fileView() && sel.kind === 'file' && isMarkdown(sel.path) ? sel.path : null;
  });
  /** Rendered instead of the blocks: a Markdown file, unless the user wants to see its changes. */
  protected readonly preview = computed(() => !!this.markdownPath() && this.store.markdownView() === 'preview');
  /** The lines of the whole Markdown file; undefined while loading, null when not available (removed file). */
  protected readonly markdownLines = computed<DisplayLine[] | null | undefined>(() => {
    const path = this.markdownPath();
    const file = path ? this.store.wholeFiles().get(path) : undefined;
    if (file === undefined || file === 'loading') return undefined;
    if (file === null || !file.lines.some((l) => l.type !== 'del')) return null;
    return file.lines;
  });
  /** A line to show among the changes once they are there (from a change in the preview). */
  private readonly pendingLine = signal<{ line: number; old: boolean } | null>(null);

  constructor() {
    effect(() => {
      const path = this.preview() ? this.markdownPath() : null;
      if (path) {
        untracked(() => this.store.ensureWholeFile(path));
      }
    });
    afterRenderEffect(() => {
      const pending = this.pendingLine();
      if (pending && !this.preview()) {
        this.pendingLine.set(null);
        const row = (this.host.nativeElement as HTMLElement)
          .querySelector<HTMLElement>(`.row[data-${pending.old ? 'old' : 'new'}="${pending.line}"]`);
        if (row) {
          row.scrollIntoView({ behavior: 'smooth', block: 'center' });
          row.classList.remove('flash-line');
          void row.offsetWidth;
          row.classList.add('flash-line');
          setTimeout(() => row.classList.remove('flash-line'), 1600);
        }
      }
    });
    afterRenderEffect(() => {
      const target = this.store.focusSegment();
      if (target && this.scrollTo(target)) {
        this.store.focusSegment.set(null);
      }
    });
  }

  /** A change of the Markdown preview at its place among the changes. */
  protected showInChanges(target: { line: number; old: boolean }): void {
    this.pendingLine.set(target);
    this.store.setMarkdownView('changes');
  }

  protected scrollTo(segmentId: string): boolean {
    const index = this.slots().findIndex((s) => s.segmentId === segmentId);
    if (this.stepIndex() != null && index >= 0 && this.stepIndex() !== index) {
      this.stepIndex.set(index);
      this.store.focusSegment.set(segmentId);
      return false;
    }
    const el = (this.host.nativeElement as HTMLElement).querySelector<HTMLElement>(`app-code-block[data-segment="${segmentId}"]`);
    if (!el) {
      return false;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1400);
    const line = this.store.takeFocusLine(segmentId);
    if (line != null) {
      flashLine(el, line);
    }
    return true;
  }

  protected startSteps(): void {
    const firstOpen = this.slots().findIndex((s) => {
      const p = this.store.progressOf([s]);
      return p.ok < p.total;
    });
    this.stepIndex.set(Math.max(0, firstOpen));
  }

  protected step(delta: number): void {
    this.stepIndex.set(Math.min(this.slots().length - 1, Math.max(0, (this.stepIndex() ?? 0) + delta)));
  }

  protected okAndNext(): void {
    const slot = this.slots()[this.stepIndex() ?? 0];
    if (!slot) return;
    this.store.mark(this.store.linesOf([slot]), true, `segment:${slot.segmentId}`);
    if ((this.stepIndex() ?? 0) < this.slots().length - 1) {
      this.step(1);
    } else {
      this.stepIndex.set(null);
      this.store.notify(t('Alle Blöcke durchgearbeitet'));
    }
  }

  protected markAllEverywhere(): void {
    this.store.toggleEverywhere(this.store.linesOf(this.slots()), this.scope());
  }

  protected markAll(): void {
    this.store.toggle(this.store.linesOf(this.slots()), this.scope());
  }

  /**
   * A line of a test (an assertion in the Spec-Diff): scroll to that row of the block when it is shown here and
   * expanded, else to the block (or to its place elsewhere).
   */
  protected openLine(target: SpecLineTarget): void {
    const block = (this.host.nativeElement as HTMLElement).querySelector<HTMLElement>(`app-code-block[data-segment="${target.segmentId}"]`);
    const row = block?.querySelector<HTMLElement>(`.row[data-${target.old ? 'old' : 'new'}="${target.line}"]`);
    if (!row || this.stepIndex() != null) {
      if (!target.old) {
        this.store.focusLine.set({ segmentId: target.segmentId, line: target.line });
      }
      this.openRef(target.segmentId);
      return;
    }
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.remove('flash-line');
    void row.offsetWidth;
    row.classList.add('flash-line');
    setTimeout(() => row.classList.remove('flash-line'), 1600);
  }

  /** A call-site chip outside a flow view: show the called code at its place (flow or group). */
  protected openRef(segmentId: string): void {
    if (!this.slots().some((s) => s.segmentId === segmentId)) {
      this.store.reveal(segmentId);
    } else if (!this.scrollTo(segmentId)) {
      this.store.focusSegment.set(segmentId);
    }
  }
}
