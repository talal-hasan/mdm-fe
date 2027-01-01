import { Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin, Overlay } from '@angular/cdk/overlay';

export interface CmsSelectOption {
  value: string;
  label: string;
}

/** Options drawn at a time; more are added as the list is scrolled. */
const RENDER_STEP = 100;

/**
 * A typeable dropdown for the CMS wizard's long lists (item names alone run
 * past 2000 rows), standing in for a native <select> that could only be
 * scrolled.
 *
 * Filtering is local over the options already loaded, so no extra request
 * is made and what is emitted is still the option's own value. It is a
 * loose match: each typed word may appear anywhere in the label, in any
 * order -- "acid dye" finds "DYE STUFF ACID RED" as well as "ACID DYESTUFF".
 */
@Component({
  selector: 'app-cms-search-select',
  imports: [CdkConnectedOverlay, CdkOverlayOrigin],
  template: `
    <div class="ss__row">
      <input
        #trigger
        cdkOverlayOrigin
        #origin="cdkOverlayOrigin"
        class="ss__control"
        role="combobox"
        aria-autocomplete="list"
        autocomplete="off"
        [attr.aria-expanded]="open()"
        [disabled]="disabled()"
        [value]="typed() ? filter() : selectedLabel()"
        [placeholder]="placeholder()"
        (focus)="openList()"
        (click)="openList()"
        (blur)="closeSoon()"
        (input)="onType(asInput($event))"
        (keydown)="onKey($event)"
      />
      @if (selectedLabel() && !disabled()) {
        <button type="button" class="ss__clear" title="Clear selection" aria-label="Clear selection" (click)="clear()">&#10005;</button>
      }
    </div>

    <ng-template
      cdkConnectedOverlay
      [cdkConnectedOverlayOrigin]="origin"
      [cdkConnectedOverlayOpen]="open()"
      [cdkConnectedOverlayWidth]="width()"
      [cdkConnectedOverlayPositions]="positions"
      [cdkConnectedOverlayViewportMargin]="8"
      [cdkConnectedOverlayScrollStrategy]="scrollStrategy"
      (detach)="open.set(false)"
    >
      <div class="ss__menu" role="listbox" #menu (scroll)="onScroll($event)">
        @for (o of visible(); track o.value; let i = $index) {
          <button
            type="button"
            class="ss__option"
            role="option"
            [attr.aria-selected]="o.value === value()"
            [class.ss__option--on]="o.value === value()"
            [class.ss__option--hl]="i === highlight()"
            (mouseenter)="highlight.set(i)"
            (mousedown)="$event.preventDefault(); choose(o)"
          >{{ o.label }}</button>
        } @empty {
          <div class="ss__empty">{{ options().length ? noMatchText() : emptyText() }}</div>
        }
        @if (status()) {
          <div class="ss__status" role="status" (mousedown)="$event.preventDefault()">
            <span>{{ status() }}</span>
            @if (retryable()) {
              <button type="button" class="ss__retry" (click)="retry.emit()">Retry</button>
            }
          </div>
        }
      </div>
    </ng-template>
  `,
  styles: `
    :host { display: block; }
    .ss__row { position: relative; }
    .ss__control {
      width: 100%;
      height: 40px;
      padding: 0 34px 0 14px;
      box-sizing: border-box;
      font: inherit;
      font-size: 13px;
      color: var(--mdm-text);
      background: var(--mdm-surface-1);
      border: 1px solid var(--mdm-outline);
      border-radius: var(--mdm-radius-sm);
      outline: none;
      transition: background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;

      &:focus {
        background: var(--mdm-card);
        border-color: var(--mdm-accent);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--mdm-accent) 12%, transparent);
      }
      &:disabled { opacity: 0.6; cursor: not-allowed; }
    }
    .ss__clear {
      position: absolute;
      top: 50%;
      right: 8px;
      transform: translateY(-50%);
      width: 22px;
      height: 22px;
      padding: 0;
      font-size: 10px;
      color: var(--mdm-text-3);
      background: none;
      border: 0;
      border-radius: 50%;
      cursor: pointer;

      &:hover { background: var(--mdm-state-hover); color: var(--mdm-text); }
    }
    .ss__menu {
      max-height: 260px;
      overflow-y: auto;
      overflow-x: hidden;
      scroll-padding-bottom: 34px;
      background: var(--mdm-card);
      border: 1px solid var(--mdm-outline-variant);
      border-radius: var(--mdm-radius-sm);
      box-shadow: 0 8px 32px rgba(0, 0, 0, 0.14), 0 2px 8px rgba(0, 0, 0, 0.07);
      scrollbar-width: thin;
    }
    .ss__option {
      display: block;
      width: 100%;
      padding: 9px 12px;
      font: inherit;
      font-size: 13px;
      text-align: left;
      color: var(--mdm-text);
      background: none;
      border: 0;
      border-bottom: 1px solid var(--mdm-outline-variant);
      cursor: pointer;

      &:last-child { border-bottom: 0; }
    }
    .ss__option--on { color: var(--mdm-accent); font-weight: 600; }
    .ss__option--hl { background: var(--mdm-accent-tint); color: var(--mdm-accent); }
    .ss__status {
      position: sticky;
      bottom: 0;
      display: flex;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      font-size: 12px;
      color: var(--mdm-text-3);
      background: var(--mdm-card);
      border-top: 1px solid var(--mdm-outline-variant);
    }
    .ss__retry {
      padding: 0;
      font: inherit;
      color: var(--mdm-accent);
      background: none;
      border: 0;
      cursor: pointer;
    }
    .ss__empty {
      padding: 12px;
      font-size: 12px;
      color: var(--mdm-text-3);
      text-align: center;
    }
  `,
})
export class CmsSearchSelect {
  options = input.required<CmsSelectOption[]>();
  value = input<string>('');
  placeholder = input<string>('Type to search…');
  emptyText = input<string>('Loading…');
  disabled = input<boolean>(false);
  noMatchText = input<string>('No matches');
  /** A note pinned under the list, e.g. while options are still arriving. */
  status = input<string>('');
  retryable = input<boolean>(false);
  retry = output<void>();
  /** The chosen option's value, or null when the selection is cleared. */
  picked = output<string | null>();

  protected open = signal(false);
  protected filter = signal('');
  // Until the user types, the box keeps showing the current choice and the
  // list is unfiltered; reopening a filled field must not read as cleared.
  protected typed = signal(false);
  protected highlight = signal(0);
  private limit = signal(RENDER_STEP);
  // A choice from far down a long list is shown first on reopening, rather
  // than drawing every row above it.
  private pinned = signal('');

  private trigger = viewChild<ElementRef<HTMLInputElement>>('trigger');
  private menu = viewChild<ElementRef<HTMLElement>>('menu');
  private closeTimer?: ReturnType<typeof setTimeout>;

  // Follows the field while the wizard's panel scrolls, and closes once the
  // field leaves the view instead of floating over the header.
  protected readonly scrollStrategy = inject(Overlay).scrollStrategies.reposition({ autoClose: true });
  protected readonly positions = [
    { originX: 'start' as const, originY: 'bottom' as const, overlayX: 'start' as const, overlayY: 'top' as const, offsetY: 4 },
    { originX: 'start' as const, originY: 'top' as const, overlayX: 'start' as const, overlayY: 'bottom' as const, offsetY: -4 },
  ];

  protected width = signal(300);

  protected selectedLabel = computed(() => {
    const v = this.value();
    if (!v) return '';
    return this.options().find((o) => o.value === v)?.label ?? '';
  });

  protected filtered = computed(() => {
    const words = this.typed() ? this.filter().trim().toLowerCase().split(/\s+/).filter(Boolean) : [];
    const all = this.options();
    if (!words.length) {
      const pin = this.pinned();
      const chosen = pin ? all.find((o) => o.value === pin) : undefined;
      return chosen ? [chosen, ...all.filter((o) => o !== chosen)] : all;
    }
    return all.filter((o) => {
      const label = o.label.toLowerCase();
      return words.every((w) => label.includes(w));
    });
  });

  protected visible = computed(() => this.filtered().slice(0, this.limit()));

  protected asInput = (e: Event): string => (e.target as HTMLInputElement).value;

  protected openList(): void {
    if (this.disabled()) return;
    clearTimeout(this.closeTimer);
    const el = this.trigger()?.nativeElement;
    if (el) this.width.set(el.getBoundingClientRect().width);
    if (!this.open()) {
      this.typed.set(false);
      this.filter.set('');
      const idx = this.options().findIndex((o) => o.value === this.value());
      const far = idx >= RENDER_STEP;
      this.pinned.set(far ? this.value() : '');
      this.limit.set(RENDER_STEP);
      this.highlight.set(far ? 0 : Math.max(idx, 0));
      this.open.set(true);
      if (idx > 0 && !far) queueMicrotask(() => this.scrollHighlightIntoView());
    }
  }

  protected closeSoon(): void {
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => {
      this.open.set(false);
      this.typed.set(false);
      this.filter.set('');
    }, 120);
  }

  protected onType(v: string): void {
    // openList() resets the filter when it opens, so it runs first.
    if (!this.open()) this.openList();
    this.filter.set(v);
    this.typed.set(true);
    this.highlight.set(0);
    this.limit.set(RENDER_STEP);
    const menu = this.menu()?.nativeElement;
    if (menu) menu.scrollTop = 0;
  }

  protected onKey(e: KeyboardEvent): void {
    const list = this.filtered();
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (!this.open()) { this.openList(); return; }
        this.highlight.update((i) => Math.max(Math.min(i + 1, list.length - 1), 0));
        if (this.highlight() >= this.limit()) this.limit.update((n) => n + RENDER_STEP);
        this.scrollHighlightIntoView();
        break;
      case 'ArrowUp':
        e.preventDefault();
        this.highlight.update((i) => Math.max(i - 1, 0));
        this.scrollHighlightIntoView();
        break;
      case 'Enter': {
        e.preventDefault();
        const o = list[this.highlight()];
        if (this.open() && o) this.choose(o);
        break;
      }
      case 'Escape':
        if (this.open()) {
          e.preventDefault();
          this.open.set(false);
          this.typed.set(false);
        }
        break;
      case 'Tab':
        this.open.set(false);
        this.typed.set(false);
        break;
    }
  }

  protected onScroll(e: Event): void {
    const el = e.target as HTMLElement;
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 80) return;
    if (this.limit() < this.filtered().length) this.limit.update((n) => n + RENDER_STEP);
  }

  protected choose(o: CmsSelectOption): void {
    this.picked.emit(o.value);
    this.open.set(false);
    this.typed.set(false);
    this.filter.set('');
  }

  protected clear(): void {
    this.picked.emit(null);
    this.typed.set(false);
    this.filter.set('');
  }

  private scrollHighlightIntoView(): void {
    // After a render, so a row just added by the keyboard exists.
    setTimeout(() => this.scrollToHighlight());
  }

  private scrollToHighlight(): void {
    const menu = this.menu()?.nativeElement;
    const row = menu?.children.item(this.highlight()) as HTMLElement | null;
    row?.scrollIntoView({ block: 'nearest' });
  }
}
