/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { DATE_PRESETS, type DashboardFilter, FILTER_ID, MAX_FILTERS } from '@paarvix/shared';
import { IconComponent } from '../../../core/ui/icon.component';
import type { SavedQuery } from '../../queries/queries-api.service';

/** A name usable in the address and in SQL: "Exam date" becomes exam_date. */
export function filterIdFrom(label: string, taken: string[]): string {
  let base = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
  if (!/^[a-z]/.test(base)) base = `f_${base}`.slice(0, 24);
  let id = base.replace(/_+$/, '') || 'filter';
  for (let n = 2; taken.includes(id); n++) id = `${base}_${n}`;
  return FILTER_ID.test(id) ? id : `filter_${taken.length + 1}`;
}

/** Adds and configures a dashboard's filters while editing. Saved with the dashboard. */
@Component({
  selector: 'pvx-filter-editor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, IconComponent],
  template: `
    <section class="pvx-panel editor" [attr.aria-label]="'filters.editTitle' | translate">
      <div class="head">
        <h2>{{ 'filters.editTitle' | translate }}</h2>
        <button type="button" class="pvx-btn small" (click)="add('select')" [disabled]="filters().length >= max"><pvx-icon name="plus" [size]="16" />{{ 'filters.addSelect' | translate }}</button>
        <button type="button" class="pvx-btn small" (click)="add('date')" [disabled]="filters().length >= max"><pvx-icon name="plus" [size]="16" />{{ 'filters.addDate' | translate }}</button>
      </div>
      <p class="hint">{{ 'filters.editHint' | translate }}</p>
      @for (f of filters(); track f.id; let i = $index) {
        <fieldset class="row">
          <legend>{{ f.label || f.id }} <code>{{ placeholder(f) }}</code></legend>
          <label class="pvx-field"><span>{{ 'filters.label' | translate }}</span>
            <input class="pvx-input" [value]="f.label" maxlength="60" (input)="patch(i, { label: $any($event.target).value })" /></label>
          <label class="pvx-field"><span>{{ 'filters.id' | translate }}</span>
            <input class="pvx-input" [value]="f.id" maxlength="30" (change)="rename(i, $any($event.target).value)" spellcheck="false" /></label>
          <label class="pvx-field"><span>{{ 'filters.column' | translate }}</span>
            <input class="pvx-input" [value]="f.column ?? ''" maxlength="100" (input)="patch(i, { column: $any($event.target).value || undefined })"
              [placeholder]="'filters.columnHint' | translate" /></label>
          @if (f.type === 'select') {
            <label class="pvx-field"><span>{{ 'filters.source' | translate }}</span>
              <select class="pvx-select" [value]="f.optionsQueryId ?? ''" (change)="patch(i, { optionsQueryId: $any($event.target).value || undefined })">
                <option value="">{{ 'filters.sourceStatic' | translate }}</option>
                @for (q of queries(); track q.id) { <option [value]="q.id" [selected]="f.optionsQueryId === q.id">{{ 'filters.sourceQuery' | translate: { name: q.name } }}</option> }
              </select></label>
            @if (!f.optionsQueryId) {
              <label class="pvx-field"><span>{{ 'filters.options' | translate }}</span>
                <textarea class="pvx-input" rows="3" [value]="(f.options ?? []).join(newline)" (change)="patch(i, { options: lines($any($event.target).value) })"></textarea>
                <small>{{ 'filters.optionsHint' | translate }}</small></label>
            }
            <label class="pvx-check"><input type="checkbox" [checked]="!!f.multiple" (change)="patch(i, { multiple: $any($event.target).checked })" />
              <span>{{ 'filters.multiple' | translate }}</span></label>
            @if (others(f).length && f.optionsQueryId) {
              <div class="pvx-field"><span>{{ 'filters.dependsOn' | translate }}</span>
                @for (o of others(f); track o.id) {
                  <label class="pvx-check"><input type="checkbox" [checked]="f.dependsOn?.includes(o.id)" (change)="dep(i, o.id, $any($event.target).checked)" /><span>{{ o.label }}</span></label>
                }
              </div>
            }
            <label class="pvx-field"><span>{{ 'filters.default' | translate }}</span>
              <input class="pvx-input" [value]="(f.defaultValue ?? []).join(', ')" (change)="patch(i, { defaultValue: csv($any($event.target).value) })"
                [placeholder]="'filters.defaultHint' | translate" /></label>
          } @else {
            <label class="pvx-field"><span>{{ 'filters.default' | translate }}</span>
              <select class="pvx-select" (change)="patch(i, { defaultValue: $any($event.target).value ? [$any($event.target).value] : undefined })">
                <option value="" [selected]="!f.defaultValue?.length">{{ 'filters.any' | translate }}</option>
                @for (p of presets; track p) { <option [value]="p" [selected]="f.defaultValue?.[0] === p">{{ 'filters.presets.' + p | translate }}</option> }
              </select></label>
          }
          <div class="row-actions">
            <button type="button" class="pvx-btn small ghost" (click)="move(i, -1)" [disabled]="i === 0" [attr.aria-label]="'filters.moveUp' | translate"><pvx-icon name="up" [size]="16" /></button>
            <button type="button" class="pvx-btn small ghost" (click)="move(i, 1)" [disabled]="i === filters().length - 1" [attr.aria-label]="'filters.moveDown' | translate"><pvx-icon name="down" [size]="16" /></button>
            <button type="button" class="pvx-btn small danger" (click)="remove(i)">{{ 'filters.remove' | translate }}</button>
          </div>
        </fieldset>
      }
    </section>
  `,
  styles: [`
    .editor { margin-bottom: 16px; }
    .head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .head h2 { margin: 0 auto 0 0; font-size: 18px; }
    .hint { color: var(--pvx-text-muted); font-size: 13px; }
    .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin: 12px 0 0; padding: 12px;
      border: 1px solid var(--pvx-border); border-radius: var(--pvx-radius); }
    legend { font-weight: 600; padding: 0 4px; }
    legend code { font-family: var(--pvx-font-code); font-size: 12px; color: var(--pvx-text-muted); margin-left: 6px; }
    .row-actions { display: flex; gap: 6px; align-items: flex-end; justify-content: flex-end; }
  `],
})
export class FilterEditorComponent {
  readonly filters = model.required<DashboardFilter[]>();
  readonly queries = input<SavedQuery[]>([]);
  readonly presets = DATE_PRESETS;
  readonly max = MAX_FILTERS;
  readonly newline = '\n';

  /** How SQL queries refer to the filter. */
  placeholder(f: DashboardFilter) {
    return `{{${f.id}}}`;
  }

  add(type: DashboardFilter['type']) {
    const label = type === 'date' ? 'Date' : 'Choice';
    const id = filterIdFrom(type === 'date' ? 'period' : 'choice', this.filters().map((f) => f.id));
    this.filters.update((l) => [...l, type === 'date' ? { id, label, type, defaultValue: ['last_30_days'] } : { id, label, type, options: [] }]);
  }

  patch(i: number, p: Partial<DashboardFilter>) {
    this.filters.update((l) => l.map((f, n) => (n === i ? { ...f, ...p } : f)));
  }

  /** The name used in the address and in SQL. Filters that depend on it follow the new name. */
  rename(i: number, raw: string) {
    const old = this.filters()[i].id;
    const id = filterIdFrom(raw || old, this.filters().filter((_, n) => n !== i).map((f) => f.id));
    if (id === old) return;
    this.filters.update((l) => l.map((f, n) => ({ ...f, id: n === i ? id : f.id, dependsOn: f.dependsOn?.map((d) => (d === old ? id : d)) })));
  }

  remove(i: number) {
    const gone = this.filters()[i].id;
    this.filters.update((l) => l.filter((_, n) => n !== i).map((f) => ({ ...f, dependsOn: f.dependsOn?.filter((d) => d !== gone) })));
  }

  move(i: number, step: number) {
    this.filters.update((l) => {
      const next = [...l];
      const [f] = next.splice(i, 1);
      next.splice(i + step, 0, f);
      return next;
    });
  }

  others(f: DashboardFilter) {
    return this.filters().filter((o) => o.id !== f.id && o.type === 'select');
  }

  dep(i: number, id: string, on: boolean) {
    const cur = this.filters()[i].dependsOn ?? [];
    this.patch(i, { dependsOn: on ? [...cur, id] : cur.filter((d) => d !== id) });
  }

  lines(v: string) {
    return v.split('\n').map((s) => s.trim()).filter(Boolean);
  }

  csv(v: string) {
    const list = v.split(',').map((s) => s.trim()).filter(Boolean);
    return list.length ? list : undefined;
  }
}
