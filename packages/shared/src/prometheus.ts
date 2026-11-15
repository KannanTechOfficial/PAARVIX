/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * A saved PromQL query (kind "promql"). The expression is stored in Query.sql, these options in Query.querySpec.
 *
 * - range: one series per label set over the dashboard time range; line and area panels draw it.
 * - instant: one row per label set at the end of the range, with its labels as columns; tables, KPIs and filters use it.
 *
 * In the expression, {{filter}} becomes the chosen values as a regular expression (".+" when none is chosen),
 * for use as label=~"{{filter}}". {{range.window}} becomes a rate window that suits the step, e.g. 5m.
 */
export interface PromQueryOptions {
  mode: 'range' | 'instant';
  /** Series name pattern, e.g. "{instance} {mode}". Empty: the labels that differ between series. */
  legend?: string;
  /** Instant only: the name of the value column. Default "value". */
  valueName?: string;
  /** Instant only: show the value as text, e.g. { "1": "Up", "0": "Down" }. */
  valueMap?: Record<string, string>;
  /** Instant only: more expressions joined on one label, each adding a column (a server fleet table). */
  columns?: PromExtraColumn[];
  /** The label the extra columns are joined on, e.g. "instance". */
  joinLabel?: string;
  /** Instant only: keep just these labels as columns. Empty keeps all but __name__. */
  labels?: string[];
}

export interface PromExtraColumn {
  as: string;
  expr: string;
  valueMap?: Record<string, string>;
}

export const MAX_PROM_COLUMNS = 8;
export const MAX_PROM_EXPR = 10_000;

/** Filter values inside a PromQL regular expression in double quotes: regex and string escaping both applied. */
export function promRegexValue(values: string[]): string {
  if (!values.length) return '.+';
  const esc = (v: string) => v.replace(/[\\.*+?^${}()|[\]]/g, '\\$&');
  return values.map(esc).join('|').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '');
}
