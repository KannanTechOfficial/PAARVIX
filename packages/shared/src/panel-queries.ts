/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * A panel's queries (A, B, C, ...), the expressions worked out over them, how the results are merged
 * into the one result the panel draws, and the panel's own query options (max data points, minimum
 * interval, a relative time of its own and a time shift).
 *
 * The server runs all of this. A viewer sends only the dashboard id, the panel id and filter values.
 *
 * Older panels have a single `queryId`. panelQueriesOf reads both, so they keep working unchanged.
 */
import { z } from 'zod';
import {
  type ExprFrame, ExpressionError, EXPRESSION_TYPES, type ExpressionType, REDUCE_FNS, RESAMPLE_FILLS, type ReduceFn, type ResampleFill,
  THRESHOLD_OPS, type ThresholdOp, MAX_EXPRESSION_CHARS, keyField, mathFrame, parseExpression, expressionRefs, reduceFrame, resampleFrame,
  thresholdFrame, toTimeMs,
} from './expressions';
import { durationMs } from './time-range';

export const PANEL_REF_ID = /^[A-Z][A-Z0-9_]{0,9}$/;
export const MAX_PANEL_QUERIES = 8;
export const MAX_PANEL_EXPRESSIONS = 6;
export const MAX_DATA_POINTS_LIMIT = 10_000;
export type PanelQueryKind = 'builder' | 'sql' | 'promql';

/** A query kept inside the panel instead of saved on its own. */
export interface PanelInlineQuery {
  datasourceId: string;
  kind: PanelQueryKind;
  /** SQL text, or the PromQL expression. */
  sql?: string;
  /** Builder: the query spec. PromQL: its options (range or instant, legend, columns). */
  spec?: Record<string, unknown>;
}

export interface PanelQuery {
  refId: string;
  /** A saved query. Exactly one of queryId and inline is set. */
  queryId?: string;
  inline?: PanelInlineQuery;
  /** Run (expressions can use it) but not shown. */
  hide?: boolean;
}

export interface PanelExpression {
  refId: string;
  type: ExpressionType;
  /** math: the formula, e.g. "$A / $B * 100". */
  expression?: string;
  /** reduce, resample, threshold: the query or expression it works on. */
  input?: string;
  /** reduce; resample (how values in one interval are combined). */
  reducer?: ReduceFn;
  /** resample: e.g. "5m". */
  interval?: string;
  fill?: ResampleFill;
  /** threshold. */
  op?: ThresholdOp;
  value?: number;
  value2?: number;
  hide?: boolean;
}

/**
 * How several results become one.
 * series: matched on the first column (time or label); every number column becomes a series.
 * join: matched on the column `on`. concat: rows one after another. auto: tables concatenate
 * (or join when `on` is set), everything else uses series.
 */
export type PanelMergeMode = 'auto' | 'series' | 'join' | 'concat';
export const PANEL_MERGE_MODES: PanelMergeMode[] = ['auto', 'series', 'join', 'concat'];
export interface PanelMerge {
  mode: PanelMergeMode;
  on?: string;
}

export interface PanelQueryOptions {
  /** At most this many rows are drawn; longer results are thinned evenly. Also sets the PromQL step. */
  maxDataPoints?: number;
  /** The smallest PromQL step, e.g. "1m". */
  minInterval?: string;
  /** The panel looks at its own window ending now (or at the dashboard's end), e.g. "24h". */
  timeFrom?: string;
  /** The panel's window moved back by this much, e.g. "1d" for "same time yesterday". */
  timeShift?: string;
}

/** Durations the query options accept: 1 to 9999 of s, m, h or d. */
const DURATION = /^\d{1,4}[smhd]$/;

const refId = z.string().regex(PANEL_REF_ID, 'Query names are a capital letter, e.g. A');

export const panelInlineQuerySchema = z.object({
  datasourceId: z.string().min(1).max(64),
  kind: z.enum(['builder', 'sql', 'promql']),
  sql: z.string().max(100_000).optional(),
  spec: z.record(z.string(), z.unknown()).optional(),
});

export const panelQuerySchema = z
  .object({
    refId,
    queryId: z.string().min(1).max(64).optional(),
    inline: panelInlineQuerySchema.optional(),
    hide: z.boolean().optional(),
  })
  .refine((q) => !!q.queryId !== !!q.inline, 'Each query is either a saved query or written in the panel');

export const panelExpressionSchema = z.object({
  refId,
  type: z.enum(EXPRESSION_TYPES as [ExpressionType, ...ExpressionType[]]),
  expression: z.string().max(MAX_EXPRESSION_CHARS).optional(),
  input: refId.optional(),
  reducer: z.enum(REDUCE_FNS as [ReduceFn, ...ReduceFn[]]).optional(),
  interval: z.string().regex(DURATION, 'Write an interval like 5m or 1h').optional(),
  fill: z.enum(RESAMPLE_FILLS as [ResampleFill, ...ResampleFill[]]).optional(),
  op: z.enum(THRESHOLD_OPS as [ThresholdOp, ...ThresholdOp[]]).optional(),
  value: z.number().finite().optional(),
  value2: z.number().finite().optional(),
  hide: z.boolean().optional(),
});

export const panelMergeSchema = z.object({
  mode: z.enum(PANEL_MERGE_MODES as [PanelMergeMode, ...PanelMergeMode[]]),
  on: z.string().min(1).max(100).optional(),
});

export const panelQueryOptionsSchema = z.object({
  maxDataPoints: z.int().min(2).max(MAX_DATA_POINTS_LIMIT).optional(),
  minInterval: z.string().regex(DURATION, 'Write an interval like 30s or 1m').optional(),
  timeFrom: z.string().regex(DURATION, 'Write a time like 24h or 7d').optional(),
  timeShift: z.string().regex(DURATION, 'Write a shift like 1d').optional(),
});

/** Everything about a panel's queries, checked together: unique names, inputs that exist, formulas that parse. */
export const panelQueriesBlockSchema = z
  .object({
    queries: z.array(panelQuerySchema).max(MAX_PANEL_QUERIES),
    expressions: z.array(panelExpressionSchema).max(MAX_PANEL_EXPRESSIONS).optional(),
    merge: panelMergeSchema.optional(),
    queryOptions: panelQueryOptionsSchema.optional(),
  })
  .superRefine((b, ctx) => {
    const known = new Set<string>();
    for (const q of b.queries) {
      if (known.has(q.refId)) ctx.addIssue({ code: 'custom', message: `The name ${q.refId} is used twice` });
      known.add(q.refId);
    }
    for (const e of b.expressions ?? []) {
      if (known.has(e.refId)) ctx.addIssue({ code: 'custom', message: `The name ${e.refId} is used twice` });
      const problem = expressionProblem(e, known);
      if (problem) ctx.addIssue({ code: 'custom', message: `${e.refId}: ${problem}` });
      known.add(e.refId);
    }
    const o = b.queryOptions;
    if (o?.timeFrom && durationMs(o.timeFrom)! > 400 * 86_400_000) ctx.addIssue({ code: 'custom', message: 'The panel time can be at most 400 days' });
    if (o?.timeShift && durationMs(o.timeShift)! > 3650 * 86_400_000) ctx.addIssue({ code: 'custom', message: 'The time shift can be at most 10 years' });
  });

/** What is wrong with an expression, given the names before it; null when it is fine. */
export function expressionProblem(e: PanelExpression, earlier: ReadonlySet<string>): string | null {
  if (e.type === 'math') {
    try {
      const refs = expressionRefs(parseExpression(e.expression));
      const missing = refs.find((r) => !earlier.has(r.refId));
      if (missing) return `$${missing.refId} is not a query or an earlier expression`;
      if (refs.some((r) => r.refId === e.refId)) return 'a formula cannot use itself';
    } catch (err) {
      return (err as Error).message;
    }
    return null;
  }
  if (!e.input || !earlier.has(e.input)) return 'choose a query or an earlier expression to work on';
  if (e.type === 'reduce' && !e.reducer) return 'choose how to reduce';
  if (e.type === 'resample' && !e.interval) return 'choose an interval, e.g. 5m';
  if (e.type === 'threshold') {
    if (!e.op || e.value === undefined) return 'choose a test and a value';
    if ((e.op === 'between' || e.op === 'outside') && e.value2 === undefined) return 'choose both ends of the range';
  }
  return null;
}

/** The queries of a panel, reading the older single `queryId` as query A. */
export function panelQueriesOf(panel: { queryId?: string; queries?: PanelQuery[] }): PanelQuery[] {
  if (panel.queries?.length) return panel.queries;
  return panel.queryId ? [{ refId: 'A', queryId: panel.queryId }] : [];
}

/** The next free query name: A, B, ..., Z, then A1, B1, ... */
export function nextRefId(taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let round = 0; round < 10; round++) {
    for (let c = 65; c <= 90; c++) {
      const id = String.fromCharCode(c) + (round ? String(round) : '');
      if (!used.has(id)) return id;
    }
  }
  return `Q${used.size}`;
}

/** The panel's own window: a relative time of its own, then a shift back. */
export function panelTimeRange(range: { from: number; to: number }, opts?: PanelQueryOptions): { from: number; to: number } {
  let { from, to } = range;
  const own = opts?.timeFrom ? durationMs(opts.timeFrom) : null;
  if (own) from = to - own;
  const shift = opts?.timeShift ? durationMs(opts.timeShift) : null;
  if (shift) { from -= shift; to -= shift; }
  return { from, to };
}

/** At most `max` rows, picked evenly, always keeping the first and the last. */
export function thinRows<T>(rows: readonly T[], max: number | undefined): T[] {
  if (!max || rows.length <= max || max < 2) return rows as T[];
  const step = (rows.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => rows[Math.round(i * step)]);
}

/** Works out the expressions in order. Each can use the queries and any expression before it. */
export function runPanelExpressions(
  expressions: readonly PanelExpression[], frames: Readonly<Record<string, ExprFrame>>, range?: { from: number; to: number },
): Record<string, ExprFrame> {
  const all: Record<string, ExprFrame> = { ...frames };
  for (const e of expressions) {
    try {
      const input = e.input ? all[e.input] : undefined;
      if (e.type !== 'math' && !input) throw new ExpressionError(`${e.input ?? '?'} is not a query or an earlier expression`);
      switch (e.type) {
        case 'math': all[e.refId] = mathFrame(e.expression ?? '', all, e.refId); break;
        case 'reduce': all[e.refId] = reduceFrame(input!, e.reducer ?? 'last', e.refId); break;
        case 'resample': all[e.refId] = resampleFrame(input!, durationMs(e.interval ?? '') ?? 0, e.fill ?? 'null', range, e.reducer ?? 'mean'); break;
        case 'threshold': all[e.refId] = thresholdFrame(input!, e.op ?? 'gt', e.value ?? 0, e.value2, e.refId); break;
      }
    } catch (err) {
      throw new ExpressionError(`Expression ${e.refId}: ${(err as Error).message}`);
    }
  }
  return all;
}

const keyText = (v: unknown) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? '' : String(v));

/** Several results to one, by the panel's merge setting. Column names that clash get the result's name added, e.g. "count (B)". */
export function mergePanelFrames(
  parts: readonly { refId: string; frame: ExprFrame }[], merge: PanelMerge | undefined, vizType: string,
): ExprFrame & { truncated: boolean } {
  const truncated = parts.some((p) => !!p.frame.truncated);
  if (!parts.length) return { fields: [], rows: [], truncated: false };
  if (parts.length === 1) return { ...parts[0].frame, truncated };
  let mode = merge?.mode ?? 'auto';
  if (mode === 'auto') mode = vizType === 'table' ? (merge?.on ? 'join' : 'concat') : 'series';

  if (mode === 'concat') {
    const fields = [...new Set(parts.flatMap((p) => p.frame.fields))];
    return { fields, rows: parts.flatMap((p) => p.frame.rows), truncated };
  }

  // series and join: an outer join on a key column.
  const keyOf = (f: ExprFrame) => (mode === 'join' ? (merge?.on && f.fields.includes(merge.on) ? merge.on : null) : keyField(f));
  const leadKey = parts.map((p) => keyOf(p.frame)).find((k): k is string => !!k);
  if (!leadKey) {
    // Nothing to match on: every result is one value (or one row), so they sit side by side in one row.
    const fields: string[] = [];
    const row: Record<string, unknown> = {};
    for (const p of parts) for (const f of p.frame.fields) {
      const name = fields.includes(f) ? `${f} (${p.refId})` : f;
      fields.push(name);
      row[name] = p.frame.rows[0]?.[f] ?? null;
    }
    return { fields, rows: [row], truncated };
  }
  const fields = [leadKey];
  const byKey = new Map<string, Record<string, unknown>>();
  const broadcast: Record<string, unknown> = {};
  for (const p of parts) {
    const k = keyOf(p.frame);
    const rename = new Map<string, string>();
    for (const f of p.frame.fields) {
      if (f === k) continue;
      const name = fields.includes(f) ? `${f} (${p.refId})` : f;
      fields.push(name);
      rename.set(f, name);
    }
    if (!k) {
      // A single value (for example a reduced total or a target) is repeated on every row.
      if (p.frame.rows.length === 1) for (const [f, name] of rename) broadcast[name] = p.frame.rows[0][f];
      continue;
    }
    for (const r of p.frame.rows) {
      const key = keyText(r[k]);
      let row = byKey.get(key);
      if (!row) byKey.set(key, (row = { [leadKey]: r[k] }));
      for (const [f, name] of rename) row[name] = r[f];
    }
  }
  let rows = [...byKey.values()].map((r) => {
    const full: Record<string, unknown> = {};
    for (const f of fields) full[f] = r[f] ?? broadcast[f] ?? null;
    return full;
  });
  // Times from different results are put back in order.
  if (rows.length && rows.every((r) => Number.isFinite(toTimeMs(r[leadKey])) && typeof r[leadKey] !== 'number')) {
    rows = rows.sort((a, b) => toTimeMs(a[leadKey]) - toTimeMs(b[leadKey]));
  }
  const timeSeries = parts.every((p) => p.frame.timeSeries) || undefined;
  return { fields, rows, truncated, ...(timeSeries && { timeSeries }) };
}

/** What the inspector shows for one query or expression. Never connection details or secrets. */
export interface PanelInspectStep {
  refId: string;
  /** query or expression. */
  source: 'saved' | 'inline' | 'expression';
  kind: string;
  name?: string;
  datasource?: string;
  /** The query as sent, after filters and the time range are filled in; hidden when the person may not use its data source. */
  compiled?: string;
  /** Bound parameter values, in order (SQL). */
  params?: unknown[];
  durationMs: number;
  rowCount: number;
  truncated?: boolean;
  cached?: boolean;
  /** Not shown on the panel (still usable by expressions). */
  hidden?: boolean;
  /** The person may not use this query's data source, so its text and rows are left out. */
  restricted?: boolean;
  error?: string;
  fields: string[];
  rows: Record<string, unknown>[];
}

export interface PanelInspectResult {
  steps: PanelInspectStep[];
  merged: { fields: string[]; rows: Record<string, unknown>[]; truncated: boolean } | null;
  error?: string;
  time: { from: number; to: number };
  durationMs: number;
  ranAt: string;
}
