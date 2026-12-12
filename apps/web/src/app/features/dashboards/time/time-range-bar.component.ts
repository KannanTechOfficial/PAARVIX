/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { CALENDAR_PRESETS, REFRESH_CHOICES, TIME_PRESETS, type TimeOptions, fiscalYearLabel, isPresetRange, resolveTimeRange } from '@paarvix/shared';

const local = (ms: number) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** The dashboard's time range (last 15 minutes … 7 days, or a custom window) and auto-refresh. The parent keeps both in the address. */
@Component({
  selector: 'pvx-time-range-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <div class="bar" role="group" [attr.aria-label]="'time.title' | translate">
      <label class="pvx-sr-only" for="t-range">{{ 'time.range' | translate }}</label>
      <select id="t-range" class="pvx-select" [value]="isCustom() ? 'custom' : value()" (change)="pick($any($event.target).value)">
        <optgroup [label]="'time.relative' | translate">
          @for (p of presets; track p) { <option [value]="p" [selected]="value() === p">{{ 'time.preset.' + p | translate }}</option> }
        </optgroup>
        <optgroup [label]="'time.calendar' | translate">
          @for (p of calendar; track p) { <option [value]="p" [selected]="value() === p">{{ 'time.preset.' + p | translate }}</option> }
        </optgroup>
        <option value="custom" [selected]="isCustom()">{{ 'time.custom' | translate }}</option>
      </select>
      @if (value() === 'this_fy' || value() === 'last_fy') { <span class="fy">{{ fyLabel() }}</span> }
      @if (zoneLabel()) { <span class="zone" [attr.title]="'time.zone' | translate">{{ zoneLabel() }}</span> }
      @if (isCustom() || editing()) {
        <label class="inline"><span>{{ 'time.from' | translate }}</span>
          <input #from class="pvx-input" type="datetime-local" [value]="fromText()" /></label>
        <label class="inline"><span>{{ 'time.to' | translate }}</span>
          <input #to class="pvx-input" type="datetime-local" [value]="toText()" /></label>
        <button type="button" class="pvx-btn small" (click)="applyCustom(from.value, to.value)">{{ 'time.apply' | translate }}</button>
        @if (bad()) { <span class="err" role="alert">{{ 'time.invalid' | translate }}</span> }
      }
      <label class="pvx-sr-only" for="t-refresh">{{ 'time.refresh' | translate }}</label>
      <select id="t-refresh" class="pvx-select" [value]="refresh()" (change)="refreshChange.emit($any($event.target).value)" [attr.title]="'time.refresh' | translate">
        @for (r of refreshChoices; track r) { <option [value]="r">{{ 'time.every.' + r | translate }}</option> }
      </select>
    </div>
  `,
  styles: [`
    .bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 12px; }
    .bar .pvx-select { width: auto; min-width: 150px; }
    .inline { display: flex; gap: 6px; align-items: center; font-size: 13px; }
    .err { color: var(--pvx-danger); font-size: 13px; }
    .fy, .zone { font-size: 13px; color: var(--pvx-text-muted); }
  `],
})
export class TimeRangeBarComponent {
  readonly value = input('1h');
  readonly refresh = input('off');
  /** The dashboard's zone and week start, for calendar ranges. */
  readonly options = input<TimeOptions>({});
  /** Shown beside the picker when the dashboard uses a zone other than the viewer's. */
  readonly zoneLabel = input('');
  readonly changed = output<string>();
  readonly refreshChange = output<string>();

  readonly presets = TIME_PRESETS;
  readonly calendar = CALENDAR_PRESETS;
  readonly refreshChoices = REFRESH_CHOICES;
  readonly editing = signal(false);
  readonly bad = signal(false);
  readonly isCustom = computed(() => !isPresetRange(this.value()));
  private readonly window = computed(() => resolveTimeRange(this.value(), Date.now(), this.options()) ?? resolveTimeRange('1h')!);
  /** "FY 2026-27" for the financial year being shown. */
  readonly fyLabel = computed(() => fiscalYearLabel(this.window().from + 1, this.options().timeZone));
  readonly fromText = computed(() => local(this.window().from));
  readonly toText = computed(() => local(this.window().to));

  pick(v: string) {
    this.bad.set(false);
    if (v === 'custom') return this.editing.set(true);
    this.editing.set(false);
    this.changed.emit(v);
  }

  applyCustom(from: string, to: string) {
    const f = new Date(from).getTime(), t = new Date(to).getTime();
    const value = `${f}..${t}`;
    if (!resolveTimeRange(value)) return this.bad.set(true);
    this.bad.set(false);
    this.editing.set(false);
    this.changed.emit(value);
  }
}
