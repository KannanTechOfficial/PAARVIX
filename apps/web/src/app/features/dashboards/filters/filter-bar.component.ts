/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnChanges, OnDestroy, computed, inject, input, output, signal } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { DATE_PRESETS, type DashboardFilter, type FilterValues } from '@paarvix/shared';
import { type Observable, Subscription } from 'rxjs';
import { IconComponent } from '../../../core/ui/icon.component';
import { valueText } from './filter-text';

/** Loads a query-driven filter's choices, given its parents' values. */
export type OptionsLoader = (filterId: string, parents: FilterValues) => Observable<{ options: string[] }>;

/**
 * The viewer's filter bar. On a laptop the filters sit in one row above the panels; on a phone they fold
 * behind one "Filters" button so the panels keep the screen. Changing a filter clears the filters that
 * depend on it, since their old choices may no longer exist.
 */
@Component({
  selector: 'pvx-filter-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, IconComponent],
  template: `
    <div class="bar" role="search" [attr.aria-label]="'filters.title' | translate">
      <button type="button" class="pvx-btn toggle" (click)="open.set(!open())" [attr.aria-expanded]="open()">
        <pvx-icon name="filter" [size]="18" />{{ 'filters.title' | translate }}
        @if (activeCount()) { <span class="count">{{ activeCount() }}</span> }
      </button>
      <div class="items" [class.open]="open()">
        @for (f of filters(); track f.id) {
          <div class="item">
            <label class="name" [attr.for]="'flt-' + f.id">{{ f.label }}</label>
            @if (f.type === 'date') {
              <select class="pvx-select" [id]="'flt-' + f.id" (change)="pickDate(f, $any($event.target).value)">
                <!-- [selected] on each option, not [value] on the select: the options do not exist yet when the select's value is first set. -->
                <option value="" [selected]="datePick(f) === ''">{{ 'filters.any' | translate }}</option>
                @for (p of presets; track p) { <option [value]="p" [selected]="datePick(f) === p">{{ 'filters.presets.' + p | translate }}</option> }
                <option value="custom" [selected]="datePick(f) === 'custom'">{{ 'filters.custom' | translate }}</option>
              </select>
              @if (datePick(f) === 'custom') {
                <span class="range">
                  <input class="pvx-input" type="date" [value]="rangePart(f, 0)" (change)="setRange(f, 0, $any($event.target).value)"
                    [attr.aria-label]="'filters.from' | translate" />
                  <span aria-hidden="true">–</span>
                  <input class="pvx-input" type="date" [value]="rangePart(f, 1)" (change)="setRange(f, 1, $any($event.target).value)"
                    [attr.aria-label]="'filters.to' | translate" />
                </span>
              }
            } @else if (f.multiple) {
              <details class="multi" [id]="'flt-' + f.id">
                <summary class="pvx-select">{{ text(f) }}</summary>
                <div class="menu">
                  @if (loading()[f.id]) { <p class="hint">{{ 'common.loading' | translate }}</p> }
                  @for (o of optionsOf(f); track o) {
                    <label class="pvx-check"><input type="checkbox" [checked]="isOn(f, o)" (change)="toggle(f, o, $any($event.target).checked)" /><span>{{ o }}</span></label>
                  } @empty {
                    @if (!loading()[f.id]) { <p class="hint">{{ 'filters.noChoices' | translate }}</p> }
                  }
                  @if (values()[f.id]?.length) {
                    <button type="button" class="pvx-btn small ghost" (click)="set(f, [])">{{ 'filters.clear' | translate }}</button>
                  }
                </div>
              </details>
            } @else {
              <select class="pvx-select" [id]="'flt-' + f.id" (change)="set(f, $any($event.target).value ? [$any($event.target).value] : [])">
                <option value="" [selected]="!values()[f.id]?.length">{{ 'filters.all' | translate }}</option>
                @for (o of optionsOf(f); track o) { <option [value]="o" [selected]="values()[f.id]?.[0] === o">{{ o }}</option> }
              </select>
            }
          </div>
        }
        @if (activeCount()) {
          <button type="button" class="pvx-btn small ghost reset" (click)="reset.emit()">{{ 'filters.reset' | translate }}</button>
        }
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; margin-bottom: 16px; }
    .bar { display: flex; flex-direction: column; gap: 8px; }
    .toggle { display: none; align-self: flex-start; min-height: 44px; }
    .count { min-width: 22px; padding: 0 6px; border-radius: 999px; background: var(--pvx-primary); color: var(--pvx-on-primary); font-size: 12px; font-weight: 700; text-align: center; }
    .items { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; }
    .item { display: flex; flex-direction: column; gap: 4px; min-width: 160px; }
    .name { font-size: 12px; font-weight: 600; color: var(--pvx-text-muted); }
    .range { display: flex; align-items: center; gap: 6px; margin-top: 4px; }
    .range input { min-width: 0; }
    .multi { position: relative; }
    .multi summary { list-style: none; cursor: pointer; min-width: 160px; display: flex; align-items: center; }
    .multi summary::-webkit-details-marker { display: none; }
    .menu { position: absolute; z-index: 20; top: calc(100% + 4px); left: 0; min-width: 220px; max-height: 300px; overflow: auto; padding: 8px;
      display: flex; flex-direction: column; gap: 4px; background: var(--pvx-bg-raised); border: 1px solid var(--pvx-border-strong);
      border-radius: var(--pvx-radius); box-shadow: var(--pvx-shadow-md); }
    .menu .pvx-check { min-height: 36px; }
    .hint { margin: 4px; color: var(--pvx-text-muted); font-size: 13px; }
    .reset { align-self: flex-end; }
    /* Phone: one button opens the filters, each a full-width, finger-sized control. */
    @media (max-width: 700px) {
      .toggle { display: inline-flex; }
      .items { display: none; flex-direction: column; align-items: stretch; padding: 12px; background: var(--pvx-bg-card); border: 1px solid var(--pvx-border); border-radius: var(--pvx-radius); }
      .items.open { display: flex; }
      .item { min-width: 0; }
      .pvx-select, .pvx-input { min-height: 44px; width: 100%; }
      .menu { position: static; box-shadow: none; max-height: 50vh; }
    }
  `],
})
export class FilterBarComponent implements OnChanges, OnDestroy {
  readonly filters = input.required<DashboardFilter[]>();
  /** The values in force, defaults included. */
  readonly values = input.required<FilterValues>();
  readonly loader = input.required<OptionsLoader>();
  /** New values for the filters that changed, dependents included (as empty lists). */
  readonly changed = output<FilterValues>();
  readonly reset = output<void>();

  private readonly t = inject(TranslateService);
  readonly presets = DATE_PRESETS;
  readonly open = signal(false);
  readonly options = signal<Record<string, string[]>>({});
  readonly loading = signal<Record<string, boolean>>({});
  /** A custom range being typed, before both ends are known. */
  private readonly customOpen = signal<Record<string, boolean>>({});
  private readonly subs = new Map<string, Subscription>();
  private readonly lastParents = new Map<string, string>();

  readonly activeCount = computed(() => this.filters().filter((f) => this.values()[f.id]?.length).length);

  ngOnChanges() {
    // Query-driven choices load once, and again whenever the filters they depend on change.
    for (const f of this.filters()) {
      if (!f.optionsQueryId) continue;
      const parents: FilterValues = {};
      for (const d of f.dependsOn ?? []) if (this.values()[d]?.length) parents[d] = this.values()[d];
      const key = JSON.stringify(parents);
      if (this.lastParents.get(f.id) === key) continue;
      this.lastParents.set(f.id, key);
      this.subs.get(f.id)?.unsubscribe();
      this.loading.update((l) => ({ ...l, [f.id]: true }));
      this.subs.set(f.id, this.loader()(f.id, parents).subscribe({
        next: (r) => {
          this.options.update((o) => ({ ...o, [f.id]: r.options }));
          this.loading.update((l) => ({ ...l, [f.id]: false }));
        },
        error: () => this.loading.update((l) => ({ ...l, [f.id]: false })),
      }));
    }
  }

  ngOnDestroy() {
    this.subs.forEach((s) => s.unsubscribe());
  }

  optionsOf(f: DashboardFilter): string[] {
    const list = f.optionsQueryId ? this.options()[f.id] ?? [] : f.options ?? [];
    // A chosen value stays visible even when it is not in the list yet.
    const chosen = (this.values()[f.id] ?? []).filter((v) => !list.includes(v));
    return [...chosen, ...list];
  }

  text(f: DashboardFilter) {
    return valueText(f, this.values()[f.id], this.t);
  }

  isOn(f: DashboardFilter, o: string) {
    return !!this.values()[f.id]?.includes(o);
  }

  toggle(f: DashboardFilter, o: string, on: boolean) {
    const cur = this.values()[f.id] ?? [];
    this.set(f, on ? [...cur.filter((x) => x !== o), o] : cur.filter((x) => x !== o));
  }

  /** Sets one filter and clears everything that depends on it, directly or through another filter. */
  set(f: DashboardFilter, v: string[]) {
    const patch: FilterValues = { [f.id]: v };
    const clear = (id: string) => {
      for (const child of this.filters().filter((x) => x.dependsOn?.includes(id))) {
        if (patch[child.id]) continue;
        patch[child.id] = [];
        clear(child.id);
      }
    };
    clear(f.id);
    this.changed.emit(patch);
  }

  // ---------- dates ----------
  datePick(f: DashboardFilter): string {
    const v = this.values()[f.id]?.[0] ?? '';
    if (this.customOpen()[f.id] || v.includes('..')) return 'custom';
    return v;
  }

  pickDate(f: DashboardFilter, v: string) {
    if (v === 'custom') {
      this.customOpen.update((c) => ({ ...c, [f.id]: true }));
      return;
    }
    this.customOpen.update((c) => ({ ...c, [f.id]: false }));
    this.set(f, v ? [v] : []);
  }

  rangePart(f: DashboardFilter, i: 0 | 1): string {
    const v = this.values()[f.id]?.[0] ?? '';
    return v.includes('..') ? v.split('..')[i] : '';
  }

  setRange(f: DashboardFilter, i: 0 | 1, day: string) {
    const parts = [this.rangePart(f, 0), this.rangePart(f, 1)];
    parts[i] = day;
    if (parts[0] && parts[1] && parts[0] > parts[1]) parts.reverse();
    this.set(f, parts[0] || parts[1] ? [`${parts[0]}..${parts[1]}`] : []);
  }
}
