/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { Params } from '@angular/router';
import type { TranslateService } from '@ngx-translate/core';
import { ALL_VALUE, AUTO_INTERVAL, DATE_PRESETS, type DashboardFilter, type FilterValues, parseAdhoc, visibleFilters } from '@paarvix/shared';

/** DD-MM-YYYY, the Indian way of writing a date. */
export function indianDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return y && m && d ? `${d}-${m}-${y}` : iso;
}

/** A date filter value in words: "Last 30 days", or "01-11-2026 to 10-11-2026". */
export function dateText(value: string | undefined, t: TranslateService): string {
  if (!value) return t.instant('filters.any');
  if ((DATE_PRESETS as readonly string[]).includes(value)) return t.instant(`filters.presets.${value}`);
  const [a, b] = value.split('..');
  if (a && b) return t.instant('filters.between', { from: indianDate(a), to: indianDate(b) });
  if (a) return t.instant('filters.since', { from: indianDate(a) });
  if (b) return t.instant('filters.until', { to: indianDate(b) });
  return value;
}

/** One ad hoc condition in words: "dept = CSE". */
export function adhocWords(raw: string, t: TranslateService): string {
  const c = parseAdhoc(raw);
  return c ? `${c.key} ${t.instant('filters.ops.' + c.op)} ${c.value}` : raw;
}

export function valueText(f: DashboardFilter, v: string[] | undefined, t: TranslateService, labels: Record<string, string> = {}): string {
  if (f.type === 'date') return dateText(v?.[0], t);
  if (f.type === 'interval') return !v?.length || v[0] === AUTO_INTERVAL ? t.instant('filters.auto') : v[0];
  if (f.type === 'adhoc') return v?.length ? v.map((x) => adhocWords(x, t)).join(' · ') : t.instant('filters.none');
  if (f.type === 'datasource') return v?.length ? labels[v[0]] ?? v[0] : t.instant('filters.sourceDefault');
  if (!v?.length || v[0] === ALL_VALUE) return t.instant('filters.all');
  return v.length <= 2 ? v.join(', ') : t.instant('filters.nChosen', { count: v.length });
}

/** One line for screens that only show the filters, such as a TV: "Department: CSE · Period: Last 30 days". */
export function filterSummary(filters: DashboardFilter[], values: FilterValues, t: TranslateService): string {
  return visibleFilters(filters)
    .filter((f) => f.type === 'date' || values[f.id]?.length)
    .map((f) => `${f.label}: ${valueText(f, values[f.id], t)}`)
    .join(' · ');
}

/** Address parameters for the given values: f.<id> repeated per value; an explicit empty value means "cleared". */
export function filterParams(filters: DashboardFilter[], given: FilterValues): Params {
  const out: Params = {};
  for (const f of filters) {
    if (f.type === 'constant') continue;
    const key = `f.${f.id}`;
    if (!Object.prototype.hasOwnProperty.call(given, f.id)) out[key] = null;
    else out[key] = given[f.id].length ? given[f.id] : '';
  }
  return out;
}
