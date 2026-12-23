import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, input, output, viewChild } from '@angular/core';
import { t } from './i18n';

export type TabMenuAction = 'close' | 'others' | 'all';

/** About the size of the menu: it stays inside the window when a tab at its edge opens it. */
const WIDTH = 200;
const HEIGHT = 106;

/** The menu of a tab of the stripe (right mouse button, menu key): close it, the others or all of them. */
@Component({
  selector: 'app-tab-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="backdrop" (click)="closed.emit()" (contextmenu)="$event.preventDefault(); closed.emit()"></div>
    <div #menu class="menu" role="menu" [attr.aria-label]="t('Tab schliessen')" [style.left.px]="left()" [style.top.px]="top()" (keydown)="keys($event)">
      <button type="button" role="menuitem" (click)="chosen.emit('close')">{{ t('Tab schliessen') }}</button>
      <button type="button" role="menuitem" [disabled]="!others()" (click)="chosen.emit('others')">{{ t('Andere Tabs schliessen') }}</button>
      <button type="button" role="menuitem" (click)="chosen.emit('all')">{{ t('Alle Tabs schliessen') }}</button>
    </div>
  `,
  styles: `
    .backdrop {
      position: fixed;
      inset: 0;
      z-index: 30;
    }

    .menu {
      position: fixed;
      z-index: 31;
      display: flex;
      flex-direction: column;
      min-width: 180px;
      padding: 5px;
      border: 1px solid var(--border-strong);
      border-radius: 8px;
      background: var(--bg-panel);
      box-shadow: 0 8px 24px var(--shadow-color);
    }

    button {
      height: 30px;
      padding: 0 10px;
      border: 0;
      border-radius: 5px;
      background: none;
      color: var(--fg);
      font: inherit;
      font-size: 12.5px;
      text-align: left;
      white-space: nowrap;
      cursor: pointer;

      &:hover:enabled,
      &:focus-visible {
        background: var(--bg-hover);
        outline: none;
      }

      &:disabled {
        color: var(--fg-dim);
        cursor: default;
      }
    }
  `,
})
export class TabMenu {
  readonly x = input.required<number>();
  readonly y = input.required<number>();
  /** There are other tabs to close. */
  readonly others = input.required<boolean>();
  readonly chosen = output<TabMenuAction>();
  readonly closed = output<void>();

  protected readonly t = t;
  protected readonly left = computed(() => Math.max(0, Math.min(this.x(), window.innerWidth - WIDTH)));
  protected readonly top = computed(() => Math.max(0, Math.min(this.y(), window.innerHeight - HEIGHT)));
  private readonly menu = viewChild.required<ElementRef<HTMLElement>>('menu');

  constructor() {
    afterNextRender(() => this.items()[0]?.focus());
  }

  protected keys(event: KeyboardEvent): void {
    const items = this.items();
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      this.closed.emit();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
  }

  private items(): HTMLElement[] {
    return [...this.menu().nativeElement.querySelectorAll<HTMLElement>('button:enabled')];
  }
}
