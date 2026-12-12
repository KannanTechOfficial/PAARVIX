/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * Expressions: small calculations over query results, run on the server after a panel's queries.
 *
 * - math: a formula such as `$A / $B * 100`, worked out row by row (rows are matched on their first column,
 *   usually time or a label). A result with a single row counts as one number and is used for every row.
 * - reduce: each number column to one value (last, first, mean, min, max, sum, count).
 * - resample: a time series onto a regular interval, with a rule for empty intervals.
 * - threshold: 1 where a value passes a test, else 0.
 *
 * The formula language is parsed here by hand into a tree and worked out by walking that tree.
 * Nothing is ever passed to eval or Function, there is no property access, and only the functions
 * listed in FUNCTIONS can be called. Alerts can reuse parseExpression and evaluateScalar.
 */

export class ExpressionError extends Error {}

export const MAX_EXPRESSION_CHARS = 500;
const MAX_DEPTH = 40;
const MAX_NODES = 300;
/** The most intervals a resample may produce. */
export const MAX_RESAMPLE_POINTS = 10_000;

// ---------------------------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------------------------

/** A reference to a result: $A is its first number column, $A.count (or ${A.total fees}) a named column. */
export interface ExprRef {
  refId: string;
  column?: string;
}

export type ExprNode =
  | { kind: 'num'; value: number }
  | { kind: 'ref'; ref: ExprRef }
  | { kind: 'unary'; op: '-' | '!'; arg: ExprNode }
  | { kind: 'binary'; op: BinaryOp; left: ExprNode; right: ExprNode }
  | { kind: 'call'; fn: string; args: ExprNode[] };

type BinaryOp = '+' | '-' | '*' | '/' | '%' | '^' | '>' | '<' | '>=' | '<=' | '==' | '!=' | '&&' | '||';

type Token =
  | { t: 'num'; v: number; at: number }
  | { t: 'ref'; v: ExprRef; at: number }
  | { t: 'id'; v: string; at: number }
  | { t: 'op'; v: string; at: number };

const REF_ID = /^[A-Z][A-Z0-9_]{0,9}$/;

/** Functions a formula may call, with how many arguments each takes. Nothing else can be called. */
const FUNCTIONS: Readonly<Record<string, { min: number; max: number; fn: (...a: number[]) => number }>> = Object.freeze({
  abs: { min: 1, max: 1, fn: Math.abs },
  ceil: { min: 1, max: 1, fn: Math.ceil },
  floor: { min: 1, max: 1, fn: Math.floor },
  round: { min: 1, max: 2, fn: (x, d = 0) => { const p = 10 ** Math.max(0, Math.min(10, Math.trunc(d))); return Math.round(x * p) / p; } },
  sqrt: { min: 1, max: 1, fn: Math.sqrt },
  ln: { min: 1, max: 1, fn: Math.log },
  log10: { min: 1, max: 1, fn: Math.log10 },
  exp: { min: 1, max: 1, fn: Math.exp },
  min: { min: 1, max: 10, fn: (...a) => Math.min(...a) },
  max: { min: 1, max: 10, fn: (...a) => Math.max(...a) },
  /** The first value that is a number: a fallback for missing values, e.g. fill($B, 0). */
  fill: { min: 2, max: 2, fn: (x, y) => (Number.isFinite(x) ? x : y) },
});

export const EXPRESSION_FUNCTIONS = Object.keys(FUNCTIONS);

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if ((c >= '0' && c <= '9') || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i))!;
      out.push({ t: 'num', v: Number(m[0]), at: i });
      i += m[0].length;
      continue;
    }
    if (c === '$') {
      let body: string;
      const start = i;
      if (src[i + 1] === '{') {
        const end = src.indexOf('}', i + 2);
        if (end < 0) throw new ExpressionError(`A "\${" at position ${i + 1} is not closed with "}"`);
        body = src.slice(i + 2, end).trim();
        i = end + 1;
      } else {
        const m = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)?/.exec(src.slice(i + 1));
        if (!m) throw new ExpressionError(`"$" at position ${i + 1} must be followed by a query letter, e.g. $A`);
        body = m[0];
        i += 1 + m[0].length;
      }
      const dot = body.indexOf('.');
      const refId = dot < 0 ? body : body.slice(0, dot);
      const column = dot < 0 ? undefined : body.slice(dot + 1).trim();
      if (!REF_ID.test(refId)) throw new ExpressionError(`"$${body}" does not name a query: use a capital letter, e.g. $A`);
      if (column !== undefined && (!column || column.length > 100)) throw new ExpressionError(`"$${body}" has an empty or too long column name`);
      out.push({ t: 'ref', v: { refId, ...(column && { column }) }, at: start });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: 'id', v: m[0], at: i });
      i += m[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['>=', '<=', '==', '!=', '&&', '||'].includes(two)) { out.push({ t: 'op', v: two, at: i }); i += 2; continue; }
    if ('+-*/%^()<>!,'.includes(c)) { out.push({ t: 'op', v: c, at: i }); i++; continue; }
    throw new ExpressionError(`Unexpected "${c}" at position ${i + 1}`);
  }
  return out;
}

/** Binding strength of each binary operator; ^ is right-associative and binds tighter than a leading minus. */
const PRECEDENCE: Record<string, number> = {
  '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '^': 8,
};
const UNARY_PRECEDENCE = 7;

/** Text to a tree. Throws ExpressionError with a readable message for anything it does not understand. */
export function parseExpression(src: unknown): ExprNode {
  if (typeof src !== 'string' || !src.trim()) throw new ExpressionError('Write a formula, e.g. $A / $B * 100');
  if (src.length > MAX_EXPRESSION_CHARS) throw new ExpressionError(`A formula can be at most ${MAX_EXPRESSION_CHARS} characters`);
  const tokens = tokenize(src);
  let pos = 0;
  let nodes = 0;
  const node = <T extends ExprNode>(n: T): T => {
    if (++nodes > MAX_NODES) throw new ExpressionError('This formula is too long');
    return n;
  };
  const peek = () => tokens[pos];
  const isOp = (v: string) => peek()?.t === 'op' && peek()!.v === v;

  const primary = (depth: number): ExprNode => {
    if (depth > MAX_DEPTH) throw new ExpressionError('This formula has too many brackets inside each other');
    const tok = tokens[pos++];
    if (!tok) throw new ExpressionError('The formula ends too early');
    if (tok.t === 'num') {
      if (!Number.isFinite(tok.v)) throw new ExpressionError(`The number at position ${tok.at + 1} is too large`);
      return node({ kind: 'num', value: tok.v });
    }
    if (tok.t === 'ref') return node({ kind: 'ref', ref: tok.v });
    if (tok.t === 'id') {
      const name = tok.v.toLowerCase();
      const spec = Object.prototype.hasOwnProperty.call(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
      if (!spec) throw new ExpressionError(`Unknown name "${tok.v}". Functions: ${EXPRESSION_FUNCTIONS.join(', ')}`);
      if (!isOp('(')) throw new ExpressionError(`"${tok.v}" needs brackets, e.g. ${name}($A)`);
      pos++;
      const args: ExprNode[] = [];
      if (!isOp(')')) {
        for (;;) {
          args.push(expr(0, depth + 1));
          if (isOp(',')) { pos++; continue; }
          break;
        }
      }
      if (!isOp(')')) throw new ExpressionError(`"${name}(" is not closed with ")"`);
      pos++;
      if (args.length < spec.min || args.length > spec.max) {
        throw new ExpressionError(`${name} takes ${spec.min === spec.max ? spec.min : `${spec.min} to ${spec.max}`} value(s)`);
      }
      return node({ kind: 'call', fn: name, args });
    }
    if (tok.v === '(') {
      const inner = expr(0, depth + 1);
      if (!isOp(')')) throw new ExpressionError('A "(" is not closed with ")"');
      pos++;
      return inner;
    }
    if (tok.v === '-' || tok.v === '!' || tok.v === '+') {
      const arg = expr(UNARY_PRECEDENCE, depth + 1);
      return tok.v === '+' ? arg : node({ kind: 'unary', op: tok.v, arg });
    }
    throw new ExpressionError(`Unexpected "${tok.v}" at position ${tok.at + 1}`);
  };

  const expr = (minPrec: number, depth: number): ExprNode => {
    if (depth > MAX_DEPTH) throw new ExpressionError('This formula has too many brackets inside each other');
    let left = primary(depth);
    for (;;) {
      const tok = peek();
      if (!tok || tok.t !== 'op' || !(tok.v in PRECEDENCE)) break;
      const prec = PRECEDENCE[tok.v];
      if (prec < minPrec) break;
      pos++;
      // ^ is right-associative: 2^3^2 is 2^(3^2).
      const right = expr(tok.v === '^' ? prec : prec + 1, depth + 1);
      left = node({ kind: 'binary', op: tok.v as BinaryOp, left, right });
    }
    return left;
  };

  const tree = expr(0, 0);
  if (pos < tokens.length) throw new ExpressionError(`Unexpected "${String(tokens[pos].v)}" at position ${tokens[pos].at + 1}`);
  return tree;
}

/** Every result a formula refers to, in order of first use. */
export function expressionRefs(tree: ExprNode): ExprRef[] {
  const out: ExprRef[] = [];
  const seen = new Set<string>();
  const walk = (n: ExprNode) => {
    if (n.kind === 'ref') {
      const k = `${n.ref.refId}\u0000${n.ref.column ?? ''}`;
      if (!seen.has(k)) { seen.add(k); out.push(n.ref); }
    } else if (n.kind === 'unary') walk(n.arg);
    else if (n.kind === 'binary') { walk(n.left); walk(n.right); }
    else if (n.kind === 'call') n.args.forEach(walk);
  };
  walk(tree);
  return out;
}

const truthy = (x: number) => Number.isFinite(x) && x !== 0;

/** Works out a tree for one set of values. Missing or non-numeric values are NaN; results that are not finite are NaN. */
export function evaluateTree(tree: ExprNode, lookup: (ref: ExprRef) => number): number {
  const ev = (n: ExprNode): number => {
    switch (n.kind) {
      case 'num': return n.value;
      case 'ref': return lookup(n.ref);
      case 'unary': { const a = ev(n.arg); return n.op === '-' ? -a : truthy(a) ? 0 : 1; }
      case 'call': return FUNCTIONS[n.fn].fn(...n.args.map(ev));
      case 'binary': {
        if (n.op === '&&') return truthy(ev(n.left)) && truthy(ev(n.right)) ? 1 : 0;
        if (n.op === '||') return truthy(ev(n.left)) || truthy(ev(n.right)) ? 1 : 0;
        const a = ev(n.left), b = ev(n.right);
        switch (n.op) {
          case '+': return a + b;
          case '-': return a - b;
          case '*': return a * b;
          case '/': return b === 0 ? NaN : a / b;
          case '%': return b === 0 ? NaN : a % b;
          case '^': return a ** b;
          case '>': return a > b ? 1 : 0;
          case '<': return a < b ? 1 : 0;
          case '>=': return a >= b ? 1 : 0;
          case '<=': return a <= b ? 1 : 0;
          case '==': return a === b ? 1 : 0;
          case '!=': return a !== b ? 1 : 0;
        }
      }
    }
    return NaN;
  };
  const r = ev(tree);
  return Number.isFinite(r) ? r : NaN;
}

/** A formula over plain numbers, e.g. for alerts: evaluateScalar('$A / $B * 100', { A: 3, B: 4 }). Null when not a number. */
export function evaluateScalar(src: string | ExprNode, values: Readonly<Record<string, number>>): number | null {
  const tree = typeof src === 'string' ? parseExpression(src) : src;
  const r = evaluateTree(tree, (ref) => {
    if (ref.column) throw new ExpressionError(`$${ref.refId}.${ref.column}: columns cannot be used here`);
    if (!Object.prototype.hasOwnProperty.call(values, ref.refId)) throw new ExpressionError(`$${ref.refId} is not known`);
    return Number(values[ref.refId]);
  });
  return Number.isFinite(r) ? r : null;
}

// ---------------------------------------------------------------------------------------------
// Results (frames)
// ---------------------------------------------------------------------------------------------

/** A query result: column names in order, and rows. QueryResult fits this shape. */
export interface ExprFrame {
  fields: string[];
  rows: Record<string, unknown>[];
  truncated?: boolean;
  timeSeries?: boolean;
}

/** A value as a number: numbers, numeric text (databases often send decimals as text), true/false as 1/0. */
export function toNumber(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'string' && v.trim() !== '' && v.length < 40) {
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

/** A value as epoch milliseconds: a Date, ISO text, or a number in seconds or milliseconds. NaN when it is not a time. */
export function toTimeMs(v: unknown): number {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e11 ? v : v * 1000;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return Date.parse(v);
  return NaN;
}

/** Rows are matched on their first column, written as text. */
const keyOf = (v: unknown): string => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? '' : String(v));

function isNumberColumn(frame: ExprFrame, field: string): boolean {
  let seen = 0;
  for (const row of frame.rows) {
    const v = row[field];
    if (v === null || v === undefined || v === '') continue;
    if (!Number.isFinite(toNumber(v))) return false;
    if (++seen >= 20) break;
  }
  return seen > 0;
}

/** The column rows are matched on: the first column, when the frame has more than one and the first is not a number. */
export function keyField(frame: ExprFrame): string | null {
  if (frame.fields.length < 2) return null;
  const first = frame.fields[0];
  return isNumberColumn(frame, first) && !/^(time|timestamp|date|ts)$/i.test(first) ? null : first;
}

/** The number columns, other than the key. */
export function valueFields(frame: ExprFrame): string[] {
  const key = keyField(frame);
  return frame.fields.filter((f) => f !== key && isNumberColumn(frame, f));
}

const out = (v: number): number | null => (Number.isFinite(v) ? v : null);

// ---------------------------------------------------------------------------------------------
// The four expression kinds
// ---------------------------------------------------------------------------------------------

export type ExpressionType = 'math' | 'reduce' | 'resample' | 'threshold';
export const EXPRESSION_TYPES: ExpressionType[] = ['math', 'reduce', 'resample', 'threshold'];
export type ReduceFn = 'last' | 'first' | 'mean' | 'min' | 'max' | 'sum' | 'count';
export const REDUCE_FNS: ReduceFn[] = ['last', 'first', 'mean', 'min', 'max', 'sum', 'count'];
export type ResampleFill = 'none' | 'null' | 'zero' | 'previous';
export const RESAMPLE_FILLS: ResampleFill[] = ['none', 'null', 'zero', 'previous'];
export type ThresholdOp = 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'ne' | 'between' | 'outside';
export const THRESHOLD_OPS: ThresholdOp[] = ['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'between', 'outside'];

/** Reduces numbers to one. Values that are not numbers are left out; with none left, the result is null (count is 0). */
export function reduceNumbers(values: readonly number[], fn: ReduceFn): number | null {
  const v = values.filter((x) => Number.isFinite(x));
  if (fn === 'count') return v.length;
  if (!v.length) return null;
  switch (fn) {
    case 'first': return v[0];
    case 'last': return v[v.length - 1];
    case 'min': return v.reduce((a, b) => (b < a ? b : a));
    case 'max': return v.reduce((a, b) => (b > a ? b : a));
    case 'sum': return v.reduce((a, b) => a + b, 0);
    case 'mean': return v.reduce((a, b) => a + b, 0) / v.length;
  }
  return null;
}

/** A formula row by row. `name` is the output column. */
export function mathFrame(src: string | ExprNode, frames: Readonly<Record<string, ExprFrame>>, name: string): ExprFrame {
  const tree = typeof src === 'string' ? parseExpression(src) : src;
  const refs = expressionRefs(tree);
  const used = [...new Set(refs.map((r) => r.refId))];
  for (const id of used) if (!frames[id]) throw new ExpressionError(`$${id} is not a query or expression of this panel`);
  // The column each reference reads.
  const columnOf = new Map<string, string>();
  for (const r of refs) {
    const f = frames[r.refId];
    const col = r.column ?? valueFields(f)[0];
    if (!col || !f.fields.includes(col)) throw new ExpressionError(r.column ? `$${r.refId} has no column "${r.column}"` : `$${r.refId} has no number column`);
    columnOf.set(`${r.refId}\u0000${r.column ?? ''}`, col);
  }
  const scalar = (id: string) => frames[id].rows.length === 1;
  const series = used.filter((id) => !scalar(id));
  const lookupIn = (rowOf: (id: string) => Record<string, unknown> | undefined) => (ref: ExprRef) => {
    const row = rowOf(ref.refId);
    return row ? toNumber(row[columnOf.get(`${ref.refId}\u0000${ref.column ?? ''}`)!]) : NaN;
  };
  if (!series.length) {
    const v = evaluateTree(tree, lookupIn((id) => frames[id]?.rows[0]));
    return { fields: [name], rows: [{ [name]: out(v) }] };
  }
  // Rows are matched on the key column; the first series sets the order, and only keys every series has are kept.
  const lead = frames[series[0]];
  const leadKey = keyField(lead);
  const index = new Map<string, Map<string, Record<string, unknown>>>();
  for (const id of series) {
    const f = frames[id];
    const k = keyField(f);
    const m = new Map<string, Record<string, unknown>>();
    f.rows.forEach((row, i) => m.set(k ? keyOf(row[k]) : String(i), row));
    index.set(id, m);
  }
  const rows: Record<string, unknown>[] = [];
  lead.rows.forEach((leadRow, i) => {
    const key = leadKey ? keyOf(leadRow[leadKey]) : String(i);
    if (series.some((id) => !index.get(id)!.has(key))) return;
    const v = evaluateTree(tree, lookupIn((id) => (scalar(id) ? frames[id].rows[0] : index.get(id)!.get(key))));
    rows.push(leadKey ? { [leadKey]: leadRow[leadKey], [name]: out(v) } : { [name]: out(v) });
  });
  return { fields: leadKey ? [leadKey, name] : [name], rows, truncated: series.some((id) => frames[id].truncated), timeSeries: lead.timeSeries };
}

/** Each number column to one value: one row per column, as { series, <name> }. */
export function reduceFrame(frame: ExprFrame, fn: ReduceFn, name: string): ExprFrame {
  const cols = valueFields(frame);
  const rows = cols.map((c) => ({ series: c, [name]: reduceNumbers(frame.rows.map((r) => toNumber(r[c])), fn) }));
  return { fields: ['series', name], rows };
}

/**
 * A time series onto regular intervals between `range.from` and `range.to` (or the data's own span).
 * Values in one interval are combined with `fn` (mean by default). Empty intervals follow `fill`.
 */
export function resampleFrame(
  frame: ExprFrame, intervalMs: number, fill: ResampleFill = 'null', range?: { from: number; to: number }, fn: ReduceFn = 'mean',
): ExprFrame {
  if (!(intervalMs >= 1000)) throw new ExpressionError('Resample needs an interval of at least one second, e.g. 5m');
  const key = frame.fields[0];
  if (!key) return { fields: [], rows: [] };
  const cols = frame.fields.slice(1).filter((f) => isNumberColumn(frame, f));
  const points = frame.rows.map((r) => ({ t: toTimeMs(r[key]), r })).filter((p) => Number.isFinite(p.t));
  if (frame.rows.length && !points.length) throw new ExpressionError(`Resample needs a time column first; "${key}" holds no times`);
  const from = range?.from ?? Math.min(...points.map((p) => p.t));
  const to = range?.to ?? Math.max(...points.map((p) => p.t));
  if (!points.length && !range) return { fields: [key, ...cols], rows: [] };
  const start = Math.floor(from / intervalMs) * intervalMs;
  const count = Math.floor((to - start) / intervalMs) + 1;
  if (count > MAX_RESAMPLE_POINTS) throw new ExpressionError(`This interval makes ${count} points; use a longer interval (at most ${MAX_RESAMPLE_POINTS} points)`);
  const buckets: Record<string, number[]>[] = Array.from({ length: Math.max(0, count) }, () => ({}));
  for (const p of points) {
    const i = Math.floor((p.t - start) / intervalMs);
    if (i < 0 || i >= count) continue;
    for (const c of cols) (buckets[i][c] ??= []).push(toNumber(p.r[c]));
  }
  const rows: Record<string, unknown>[] = [];
  const previous: Record<string, number | null> = {};
  buckets.forEach((b, i) => {
    const empty = cols.every((c) => !b[c]?.length);
    if (empty && fill === 'none') return;
    const row: Record<string, unknown> = { [key]: new Date(start + i * intervalMs).toISOString() };
    for (const c of cols) {
      let v = b[c]?.length ? reduceNumbers(b[c], fn) : null;
      if (v === null && fill === 'zero') v = 0;
      if (v === null && fill === 'previous') v = previous[c] ?? null;
      if (v !== null) previous[c] = v;
      row[c] = v;
    }
    rows.push(row);
  });
  return { fields: [key, ...cols], rows, timeSeries: true };
}

/** 1 where the value passes, 0 where it does not, null where there is no value. Reads the first number column, or `column`. */
export function thresholdFrame(frame: ExprFrame, op: ThresholdOp, value: number, value2: number | undefined, name: string, column?: string): ExprFrame {
  const col = column ?? valueFields(frame)[0];
  if (!col || !frame.fields.includes(col)) throw new ExpressionError(column ? `There is no column "${column}"` : 'There is no number column to test');
  const lo = Math.min(value, value2 ?? value), hi = Math.max(value, value2 ?? value);
  const test = (x: number): boolean => {
    switch (op) {
      case 'gt': return x > value;
      case 'gte': return x >= value;
      case 'lt': return x < value;
      case 'lte': return x <= value;
      case 'eq': return x === value;
      case 'ne': return x !== value;
      case 'between': return x >= lo && x <= hi;
      case 'outside': return x < lo || x > hi;
    }
    return false;
  };
  const key = keyField(frame);
  const rows = frame.rows.map((r) => {
    const x = toNumber(r[col]);
    const v = Number.isFinite(x) ? (test(x) ? 1 : 0) : null;
    return key ? { [key]: r[key], [name]: v } : { [name]: v };
  });
  return { fields: key ? [key, name] : [name], rows, truncated: frame.truncated, timeSeries: frame.timeSeries };
}
