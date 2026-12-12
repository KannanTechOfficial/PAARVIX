/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { ADHOC_KEY, DATE_PRESETS, DEFAULT_INTERVALS, type DashboardFilter, FILTER_ID, FILTER_SORTS, FILTER_TYPES, MAX_FILTERS, intervalSeconds } from '@paarvix/shared';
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
        <label class="pvx-sr-only" for="flt-new-type">{{ 'filters.newType' | translate }}</label>
        <select #newType id="flt-new-type" class="pvx-select type-pick">
          @for (t of types; track t) { <option [value]="t">{{ 'filters.types.' + t | translate }}</option> }
        </select>
        <button type="button" class="pvx-btn small" (click)="add($any(newType.value))" [disabled]="filters().length >= max"><pvx-icon name="plus" [size]="16" />{{ 'filters.add' | translate }}</button>
      </div>
      <p class="hint">{{ 'filters.editHint' | translate }}</p>
      @for (f of filters(); track f.id; let i = $index) {
        <fieldset class="row">
          <legend>{{ f.label || f.id }} <span class="kind">{{ 'filters.types.' + f.type | translate }}</span> <code>{{ placeholder(f) }}</code></legend>
          <label class="pvx-field"><span>{{ 'filters.label' | translate }}</span>
            <input class="pvx-input" [value]="f.label" maxlength="60" (input)="patch(i, { label: $any($event.target).value })" /></label>
          <label class="pvx-field"><span>{{ 'filters.id' | translate }}</span>
            <input class="pvx-input" [value]="f.id" maxlength="30" (change)="rename(i, $any($event.target).value)" spellcheck="false" /></label>
          @if (f.type === 'date' || f.type === 'select' || f.type === 'text' || f.type === 'constant') {
            <label class="pvx-field"><span>{{ 'filters.column' | translate }}</span>
              <input class="pvx-input" [value]="f.column ?? ''" maxlength="100" (input)="patch(i, { column: $any($event.target).value || undefined })"
                [placeholder]="'filters.columnHint' | translate" /></label>
          }
          @if (f.type === 'text' || f.type === 'constant') {
            <label class="pvx-field"><span>{{ (f.type === 'constant' ? 'filters.constantValue' : 'filters.default') | translate }}</span>
              <input class="pvx-input" [value]="f.defaultValue?.[0] ?? ''" maxlength="200" (change)="patch(i, { defaultValue: csvOne($any($event.target).value) })" />
              @if (f.type === 'constant') { <small>{{ 'filters.constantHint' | translate }}</small> }</label>
          }
          @if (f.type === 'interval') {
            <label class="pvx-field"><span>{{ 'filters.intervals' | translate }}</span>
              <input class="pvx-input" [value]="(f.intervals ?? []).join(', ')" (change)="setIntervals(i, $any($event.target).value)" spellcheck="false" />
              <small>{{ 'filters.intervalsHint' | translate }}</small></label>
            <label class="pvx-check"><input type="checkbox" [checked]="f.autoInterval !== false" (change)="patch(i, { autoInterval: $any($event.target).checked })" />
              <span>{{ 'filters.autoInterval' | translate }}</span></label>
          }
          @if (f.type === 'datasource') {
            <label class="pvx-field"><span>{{ 'filters.sourceType' | translate }}</span>
              <select class="pvx-select" (change)="patch(i, { sourceType: $any($event.target).value, options: undefined, defaultValue: undefined })">
                @for (t of sourceTypes(); track t) { <option [value]="t" [selected]="f.sourceType === t">{{ t }}</option> }
              </select>
              <small>{{ 'filters.sourceTypeHint' | translate }}</small></label>
          }
          @if (f.type === 'adhoc') {
            <label class="pvx-field"><span>{{ 'filters.adhocKeys' | translate }}</span>
              <input class="pvx-input" [value]="(f.options ?? []).join(', ')" (change)="setKeys(i, $any($event.target).value)" spellcheck="false" />
              <small>{{ 'filters.adhocKeysHint' | translate }}</small></label>
          }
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
            <label class="pvx-check"><input type="checkbox" [checked]="!!f.includeAll" (change)="patch(i, { includeAll: $any($event.target).checked || undefined })" />
              <span>{{ 'filters.includeAll' | translate }}</span></label>
            @if (f.includeAll) {
              <label class="pvx-field"><span>{{ 'filters.allValue' | translate }}</span>
                <input class="pvx-input" [value]="f.allValue ?? ''" maxlength="200" (change)="patch(i, { allValue: $any($event.target).value || undefined })" spellcheck="false" />
                <small>{{ 'filters.allValueHint' | translate }}</small></label>
            }
            @if (f.optionsQueryId) {
              <label class="pvx-field"><span>{{ 'filters.regex' | translate }}</span>
                <input class="pvx-input code" [value]="f.regex ?? ''" maxlength="200" (change)="patch(i, { regex: $any($event.target).value || undefined })" spellcheck="false" />
                <small>{{ 'filters.regexHint' | translate }}</small></label>
            }
            <label class="pvx-field"><span>{{ 'filters.sort' | translate }}</span>
              <select class="pvx-select" (change)="patch(i, { sort: $any($event.target).value || undefined })">
                <option value="" [selected]="!f.sort">{{ 'filters.sorts.none' | translate }}</option>
                @for (o of sorts; track o) { <option [value]="o" [selected]="f.sort === o">{{ 'filters.sorts.' + o | translate }}</option> }
              </select></label>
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
          } @else if (f.type === 'date') {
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
    legend .kind { font-weight: 400; font-size: 12px; color: var(--pvx-text-muted); }
    .type-pick { width: auto; }
    legend code { font-family: var(--pvx-font-code); font-size: 12px; color: var(--pvx-text-muted); margin-left: 6px; }
    .row-actions { display: flex; gap: 6px; align-items: flex-end; justify-content: flex-end; }
  `],
})
export class FilterEditorComponent {
  readonly filters = model.required<DashboardFilter[]>();
  readonly queries = input<SavedQuery[]>([]);
  readonly presets = DATE_PRESETS;
  readonly types = FILTER_TYPES;
  readonly sorts = FILTER_SORTS;
  readonly max = MAX_FILTERS;
  /** Data source types used by the saved queries here: the ones a picker can switch between. */
  sourceTypes() {
    return [...new Set(this.queries().map((q) => q.datasource.type))].sort();
  }
  readonly newline = '\n';

  /** How SQL queries refer to the filter. */
  placeholder(f: DashboardFilter) {
    return f.type === 'datasource' ? '' : `{{${f.id}}}`;
  }

  add(type: DashboardFilter['type']) {
    if (!FILTER_TYPES.includes(type)) return;
    const names: Record<DashboardFilter['type'], [string, string]> = {
      date: ['period', 'Date'], select: ['choice', 'Choice'], text: ['search', 'Search'], constant: ['constant', 'Constant'],
      interval: ['interval', 'Interval'], datasource: ['source', 'Data source'], adhoc: ['conditions', 'Conditions'],
    };
    const [base, label] = names[type];
    const id = filterIdFrom(base, this.filters().map((f) => f.id));
    const start: Record<DashboardFilter['type'], Partial<DashboardFilter>> = {
      date: { defaultValue: ['last_30_days'] }, select: { options: [] }, text: {}, constant: { defaultValue: ['value'] },
      interval: { intervals: [...DEFAULT_INTERVALS], autoInterval: true }, datasource: { sourceType: this.sourceTypes()[0] ?? 'postgres' }, adhoc: { options: [] },
    };
    this.filters.update((l) => [...l, { id, label, type, ...start[type] }]);
  }

  setIntervals(i: number, v: string) {
    const list = this.csv(v)?.filter((x) => intervalSeconds(x) !== null);
    this.patch(i, { intervals: list?.length ? list : [...DEFAULT_INTERVALS] });
  }

  setKeys(i: number, v: string) {
    this.patch(i, { options: (this.csv(v) ?? []).filter((k) => ADHOC_KEY.test(k)) });
  }

  csvOne(v: string) {
    return v.trim() ? [v.trim()] : undefined;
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
