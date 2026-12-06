import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommitList } from './commit-list';
import { Icon, SymbolBadge } from './icon';
import { serverText, t } from './i18n';
import { INSIGHTS, INSIGHTS_LABEL, fitness, fitnessSummary } from './insights';
import { ReviewStore, Selection, Slot } from './review.store';
import { acceptLevel } from './accept-boxes';
import { LabelPart, filterTree, labelParts, matchesAll, searchTerms } from './tree-filter';

type Tab = 'categories' | 'flows' | 'files' | 'commits';

interface TreeNode {
  id: string;
  label: string;
  hint?: string;
  icon?: string;
  symbolKind?: string | null;
  depth: number;
  selection: Selection;
  /** what the node's progress and ✓ action cover: segments at the place they are shown at */
  slots: Slot[];
  scope: string;
  /** files tab: number of blocks that are assigned to several places */
  multi?: number;
  children?: TreeNode[];
  focus?: string;
  css?: string;
  title?: string;
}

/** The "Review" tool window: categories, flows and files as trees with progress and bulk "ok" actions. */
@Component({
  selector: 'app-review-tree',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, SymbolBadge, CommitList],
  templateUrl: './review-tree.html',
  styleUrl: './review-tree.scss',
})
export class ReviewTree {
  protected readonly store = inject(ReviewStore);
  protected readonly t = t;

  /** Several commits are shown together: their short shas, and one line per commit for the tooltip. */
  protected commitShas(): string {
    return this.store.activeCommits().map((c) => c.sha.substring(0, 7)).join(', ');
  }

  protected commitsTitle(): string {
    return this.store.activeCommits().map((c) => `${c.sha.substring(0, 7)}  ${c.title}`).join('\n');
  }
  protected readonly tab = signal<Tab>('categories');
  /** The search in the tree (IntelliJ: only matching entries stay, with their path). */
  protected readonly query = signal('');
  protected readonly terms = computed(() => searchTerms(this.query()));
  /** The code of every block, lower case: the search finds blocks by what they contain, too. */
  private readonly codeOf = computed(() => {
    const code = new Map<string, string>();
    for (const [id, s] of this.store.segments()) {
      code.set(id, s.lines.map((l) => l.text ?? '').join('\n').toLowerCase());
    }
    return code;
  });
  private readonly collapsed = signal<ReadonlySet<string>>(new Set());
  /** The section "Übergreifende Ansichten & Informationen": always the first of the categories. */
  protected readonly insights = INSIGHTS;
  protected readonly insightsLabel = INSIGHTS_LABEL;
  protected readonly insightsOpen = signal(true);
  /** How the fitness functions stand, as a count beside their entry. */
  protected readonly fitnessSummary = computed(() => {
    const b = this.store.bundle();
    return b ? fitnessSummary(fitness(b)) : { ok: 0, warn: 0, fail: 0 };
  });

  protected isInsight(id: string): boolean {
    const sel = this.store.selection();
    return sel.kind === 'insight' && sel.id === id;
  }

  private readonly categoryTree = computed<TreeNode[]>(() => {
    const b = this.store.bundle();
    if (!b) return [];
    const segs = this.store.segments();
    return this.store.categories().map((c) => ({
      id: 'c:' + c.id,
      label: serverText(c.label),
      icon: c.icon,
      depth: 0,
      css: 'cat-' + c.id,
      selection: { kind: 'category', id: c.id } as Selection,
      slots: this.store.slotsFor({ kind: 'category', id: c.id }),
      scope: `category:${c.id}`,
      children: c.groups.map((g) => ({
        id: 'g:' + g.id,
        // file groups (single changes, tests, architecture/frontend categories): file name, folder as hint
        label: !g.flowId && g.label.includes('/') ? g.label.substring(g.label.lastIndexOf('/') + 1) : serverText(g.label),
        hint: g.flowId ? serverText(g.description) || undefined : g.label.includes('/') ? shortDir(g.label) : undefined,
        title: g.label.includes('/') ? g.label : serverText(g.label),
        icon: g.flowId ? 'flow' : c.id === 'logic' || c.id === 'tests' ? 'file' : 'folder',
        depth: 1,
        selection: (g.flowId ? { kind: 'flow', id: g.flowId } : { kind: 'group', id: g.id }) as Selection,
        slots: g.segmentIds.map((segmentId) => ({ segmentId, place: g.id })),
        scope: g.flowId ? `flow:${g.flowId}` : `group:${g.id}`,
        children: g.segmentIds.map((id) => {
          const s = segs.get(id)!;
          return {
            id: `s:${g.id}:${id}`,
            label: s.symbol ?? s.path.substring(s.path.lastIndexOf('/') + 1),
            hint: s.symbol ? s.path.substring(s.path.lastIndexOf('/') + 1) : t('Zeile {line}', { line: s.lineKeys[0]?.substring(1) ?? '' }),
            symbolKind: s.symbolKind,
            depth: 2,
            selection: (g.flowId ? { kind: 'flow', id: g.flowId } : { kind: 'group', id: g.id }) as Selection,
            slots: [{ segmentId: id, place: g.id }],
            scope: `segment:${id}`,
            focus: id,
          };
        }),
      })),
    }));
  });

  private readonly flowTree = computed<TreeNode[]>(() => {
    const b = this.store.bundle();
    if (!b) return [];
    const segs = this.store.segments();
    return b.analysis.flows.map((f) => ({
      id: 'f:' + f.id,
      label: serverText(f.title),
      icon: 'flow',
      depth: 0,
      selection: { kind: 'flow', id: f.id } as Selection,
      slots: f.steps.map((s) => ({ segmentId: s.segmentId, place: 'flows/' + f.id })),
      scope: `flow:${f.id}`,
      children: f.steps.map((st, i) => {
        const s = segs.get(st.segmentId)!;
        return {
          id: `fs:${f.id}:${st.segmentId}`,
          label: `${i + 1}. ${s.symbol ?? s.path}`,
          hint: s.path.substring(s.path.lastIndexOf('/') + 1),
          symbolKind: s.symbolKind,
          depth: 1 + Math.min(st.depth, 4),
          selection: { kind: 'flow', id: f.id } as Selection,
          slots: [{ segmentId: st.segmentId, place: 'flows/' + f.id }],
          scope: `segment:${st.segmentId}`,
          focus: st.segmentId,
        };
      }),
    }));
  });

  private readonly fileTree = computed<TreeNode[]>(() => {
    const b = this.store.bundle();
    if (!b) return [];
    const byFile = new Map<string, string[]>();
    const multi = new Map<string, number>();
    for (const s of b.analysis.segments) {
      byFile.set(s.path, [...(byFile.get(s.path) ?? []), s.id]);
      if ((s.places?.length ?? 0) > 1) {
        multi.set(s.path, (multi.get(s.path) ?? 0) + 1);
      }
    }
    const dirs = new Map<string, TreeNode[]>();
    for (const f of [...b.files].sort((x, y) => x.path.localeCompare(y.path))) {
      const dir = f.path.includes('/') ? f.path.substring(0, f.path.lastIndexOf('/')) : '';
      const ids = byFile.get(f.path) ?? [];
      const node: TreeNode = {
        id: 'file:' + f.path,
        label: f.path.substring(f.path.lastIndexOf('/') + 1),
        hint: `+${f.additions} −${f.deletions}`,
        icon: 'file',
        depth: 1,
        css: 'st-' + f.status,
        selection: { kind: 'file', path: f.path },
        slots: ids.map((segmentId) => ({ segmentId, place: null })),
        scope: `file:${f.path}`,
        multi: multi.get(f.path),
      };
      dirs.set(dir, [...(dirs.get(dir) ?? []), node]);
    }
    return [...dirs.entries()].map(([dir, files]) => ({
      id: 'dir:' + dir,
      label: dir || '/',
      icon: 'folder',
      depth: 0,
      selection: files.length === 1 ? files[0].selection : ({ kind: 'file', path: files[0].selection.kind === 'file' ? files[0].selection.path : '' } as Selection),
      slots: files.flatMap((f) => f.slots),
      scope: `dir:${dir}`,
      children: files,
    }));
  });

  /** The visible rows of the active tab (tree flattened, honouring collapsed nodes). */
  protected readonly rows = computed(() => {
    const tab = this.tab();
    const all = tab === 'categories' ? this.categoryTree() : tab === 'flows' ? this.flowTree() : tab === 'files' ? this.fileTree() : [];
    const terms = this.terms();
    const searching = terms.length > 0;
    const roots = searching ? filterTree(all, (n) => this.matches(n, terms)) : all;
    const out: TreeNode[] = [];
    const filtered = !!this.store.commitFilter();
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        if (filtered && this.store.progressOf(n.slots).total === 0) {
          continue; // nothing of the selected commit in there
        }
        out.push(n);
        // while searching, the path to every hit is open
        if (n.children?.length && (searching || this.isOpen(n))) {
          walk(n.children);
        }
      }
    };
    walk(roots);
    return out;
  });

  /** Name, hint and title of an entry; for a block also its code - every term has to occur. */
  private matches(n: TreeNode, terms: readonly string[]): boolean {
    if (matchesAll(`${n.label} ${n.hint ?? ''} ${n.title ?? ''}`, terms)) return true;
    if (!n.focus) return false;
    const code = this.codeOf().get(n.focus) ?? '';
    return terms.every((term) => code.includes(term));
  }

  /** Found only in the code of the block, not in its name: said beside it. */
  protected foundInCode(n: TreeNode): boolean {
    const terms = this.terms();
    return terms.length > 0 && !!n.focus && !matchesAll(`${n.label} ${n.hint ?? ''} ${n.title ?? ''}`, terms);
  }

  /** The label with the found terms highlighted. */
  protected parts(label: string): LabelPart[] {
    return labelParts(label, this.terms());
  }

  /** Some entry of the section on the whole pull request matches the search. */
  protected insightsMatch(): boolean {
    return this.insights.some((i) => this.shownInsight(t(i.label))) || (this.store.coverage().size > 0 && this.shownInsight(t('Abdeckung')));
  }

  /** Entries of the section on the whole pull request that match the search (all without a search). */
  protected shownInsight(label: string): boolean {
    const terms = this.terms();
    return !terms.length || matchesAll(label, terms);
  }

  protected clearSearch(input?: HTMLInputElement): void {
    this.query.set('');
    input?.blur();
  }

  /** Groups in the category tab start collapsed (they can be long); categories start expanded. */
  private readonly expandedGroups = signal<ReadonlySet<string>>(new Set());

  protected isOpen(n: TreeNode): boolean {
    if (this.tab() === 'categories' && n.depth >= 1) {
      return this.expandedGroups().has(n.id);
    }
    return !this.collapsed().has(n.id);
  }

  protected toggleOpen(n: TreeNode, event: Event): void {
    event.stopPropagation();
    if (this.tab() === 'categories' && n.depth >= 1) {
      const next = new Set(this.expandedGroups());
      next.has(n.id) ? next.delete(n.id) : next.add(n.id);
      this.expandedGroups.set(next);
      return;
    }
    const next = new Set(this.collapsed());
    next.has(n.id) ? next.delete(n.id) : next.add(n.id);
    this.collapsed.set(next);
  }

  protected readonly accepted = acceptLevel;

  protected progress(n: TreeNode) {
    return this.store.progressOf(n.slots);
  }

  protected isSelected(n: TreeNode): boolean {
    if (n.focus) return false;
    const sel = this.store.selection();
    const t = n.selection;
    if (sel.kind !== t.kind) return false;
    if (sel.kind === 'file' && t.kind === 'file') return sel.path === t.path && n.depth > 0;
    return 'id' in sel && 'id' in t && sel.id === t.id;
  }

  protected open(n: TreeNode): void {
    if (n.id.startsWith('dir:') && n.children?.length) {
      this.toggleOpen(n, new Event('click'));
      return;
    }
    this.store.select(n.selection);
    if (n.focus) {
      this.store.focusSegment.set(n.focus);
    }
  }

  protected switchOff(n: TreeNode, event: Event): void {
    event.stopPropagation();
    if (n.selection.kind === 'category') {
      this.store.toggleCategory(n.selection.id);
    }
  }

  protected mark(n: TreeNode, event: Event): void {
    event.stopPropagation();
    this.store.toggle(this.store.linesOf(n.slots), n.scope);
  }

  protected setTab(t: Tab): void {
    this.tab.set(t);
  }
}

/** "frontend/src/app/players/player-view.ts" -> "…/players" */
function shortDir(path: string): string {
  const dir = path.substring(0, path.lastIndexOf('/'));
  const last = dir.substring(dir.lastIndexOf('/') + 1);
  return dir.includes('/') ? '…/' + last : dir;
}
