/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * Panel depth: how each column (field) is shown, value mappings, data links, legends, tooltips,
 * table columns, the newer panel types' options, and panel repeat. All optional; a panel without
 * them looks exactly as before. The server checks every option with cleanPanelOptions().
 */

/** How a series or value is coloured. */
export type ColourMode = 'fixed' | 'thresholds' | 'palette' | 'gradient';
export const COLOUR_MODES: ColourMode[] = ['fixed', 'thresholds', 'palette', 'gradient'];

/** Display settings for one column. Every key is optional; empty means "the panel's default". */
export interface PanelFieldConfig {
  unit?: string;
  /** Digits after the point, 0 to 6. */
  decimals?: number;
  min?: number;
  max?: number;
  /** Shown instead of the column name in legends, tooltips and table headers. */
  displayName?: string;
  colourMode?: ColourMode;
  /** For colourMode fixed (and the far end of gradient): #RRGGBB. */
  colour?: string;
}

export type OverrideMatch = 'name' | 'regex' | 'type';
export const OVERRIDE_MATCHES: OverrideMatch[] = ['name', 'regex', 'type'];

/** Settings for the columns that match: by exact name, by a regular expression, or by type (number, text, time). */
export interface FieldOverride {
  match: OverrideMatch;
  value: string;
  config: PanelFieldConfig;
}

export type MappingKind = 'value' | 'range' | 'regex' | 'special';
export const MAPPING_KINDS: MappingKind[] = ['value', 'range', 'regex', 'special'];
export type SpecialValue = 'null' | 'nan' | 'empty';
export const SPECIAL_VALUES: SpecialValue[] = ['null', 'nan', 'empty'];

/** Turns a raw value into words and a colour, e.g. 1 → "Up" in green. First match wins. */
export interface ValueMapping {
  kind: MappingKind;
  /** value: the exact value. regex: the pattern. */
  match?: string;
  /** range: inclusive bounds; either may be left open. */
  from?: number;
  to?: number;
  special?: SpecialValue;
  text?: string;
  colour?: string;
}

/** Click a value → open an address or another dashboard. Placeholders are filled and URL-encoded. */
export interface DataLink {
  title: string;
  /** https://… or /d/… (an internal route). Placeholders: ${value} ${series} ${label} ${row.<column>} ${filter.<id>}. */
  url: string;
  newTab?: boolean;
  /** Only for this column; empty means any value in the panel. */
  field?: string;
}

export type LegendMode = 'list' | 'table' | 'hidden';
export type LegendPlacement = 'bottom' | 'right' | 'top';
export type LegendValue = 'last' | 'mean' | 'min' | 'max' | 'total';
export const LEGEND_VALUES: LegendValue[] = ['last', 'mean', 'min', 'max', 'total'];
export type TooltipMode = 'single' | 'all' | 'hidden';

export interface LegendOptions {
  mode?: LegendMode;
  placement?: LegendPlacement;
  values?: LegendValue[];
}

/** Time series panel. */
export interface TimeSeriesOptions {
  draw?: 'line' | 'bars' | 'points';
  /** Fill under lines fading to clear. */
  gradient?: boolean;
  /** Missing values: draw through them, or leave a gap. Default gap. */
  nulls?: 'connect' | 'gap';
  /** Columns drawn against a second axis on the right. */
  rightAxis?: string[];
  /** Thresholds as dashed lines, shaded bands, or not at all. */
  thresholdStyle?: 'off' | 'line' | 'band';
  smooth?: boolean;
}

/** Bar gauge panel. */
export interface BarGaugeOptions {
  mode?: 'basic' | 'gradient' | 'segmented';
  orientation?: 'horizontal' | 'vertical';
}

export type CellDisplay = 'text' | 'colour-text' | 'colour-bg' | 'gauge' | 'link' | 'image' | 'json';
export const CELL_DISPLAYS: CellDisplay[] = ['text', 'colour-text', 'colour-bg', 'gauge', 'link', 'image', 'json'];
export type FooterCalc = 'sum' | 'avg' | 'min' | 'max' | 'count';
export const FOOTER_CALCS: FooterCalc[] = ['sum', 'avg', 'min', 'max', 'count'];

export interface TableColumn {
  field: string;
  /** Pixels, 40 to 800. */
  width?: number;
  hidden?: boolean;
  display?: CellDisplay;
}

/** Table panel. Columns listed here come first, in this order; the rest follow. */
export interface TableOptions {
  columns?: TableColumn[];
  footer?: FooterCalc;
}

/** Dashboard list panel: dashboards the viewer may open. */
export interface DashListOptions {
  show?: 'recent' | 'favourites' | 'search';
  search?: string;
  /** Matches a dashboard tag (or, for older dashboards, #tag in the description). */
  tag?: string;
  /** Only dashboards directly in this folder. */
  folderId?: string;
  limit?: number;
}

/** Everything added to PanelViz by this file. */
export interface PanelVizExtras {
  defaults?: PanelFieldConfig;
  overrides?: FieldOverride[];
  mappings?: ValueMapping[];
  links?: DataLink[];
  legend?: LegendOptions;
  tooltip?: TooltipMode;
  timeseries?: TimeSeriesOptions;
  bargauge?: BarGaugeOptions;
  table?: TableOptions;
  dashlist?: DashListOptions;
  /** Repeat the panel once per value chosen in this multi-select filter. */
  repeat?: string;
}

export const MAX_OVERRIDES = 10;
export const MAX_MAPPINGS = 20;
export const MAX_LINKS = 5;
export const MAX_TABLE_COLUMNS = 50;
export const MAX_REPEATS = 12;

const HEX = /^#[0-9a-fA-F]{6}$/;

// ---------------- resolving ----------------

export type FieldKind = 'number' | 'text' | 'time';

function safeRegex(pattern: string): RegExp | null {
  if (pattern.length > 200) return null;
  try {
    return new RegExp(pattern, 'i');
  } catch {
    return null;
  }
}

/** The settings for one column: panel defaults, then every matching override in order. */
export function fieldConfigFor(field: string, kind: FieldKind, v: PanelVizExtras & { unit?: string; min?: number; max?: number }): PanelFieldConfig {
  const out: PanelFieldConfig = { unit: v.unit, min: v.min, max: v.max, ...strip(v.defaults ?? {}) };
  for (const o of v.overrides ?? []) {
    const hit = o.match === 'name' ? o.value === field : o.match === 'type' ? o.value === kind : !!safeRegex(o.value)?.test(field);
    if (hit) Object.assign(out, strip(o.config));
  }
  return out;
}

function strip(c: PanelFieldConfig): PanelFieldConfig {
  return Object.fromEntries(Object.entries(c).filter(([, x]) => x !== undefined && x !== '')) as PanelFieldConfig;
}

/** The first mapping that matches the value, or null. */
export function mapValue(value: unknown, mappings: readonly ValueMapping[] | undefined): { text?: string; colour?: string } | null {
  if (!mappings?.length) return null;
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  for (const m of mappings) {
    let hit = false;
    if (m.kind === 'special') {
      hit = m.special === 'null' ? value === null || value === undefined
        : m.special === 'empty' ? value === ''
        : (typeof value === 'number' && Number.isNaN(value)) || value === 'NaN';
    } else if (value === null || value === undefined) {
      hit = false;
    } else if (m.kind === 'value') {
      hit = String(value) === m.match || (Number.isFinite(n) && m.match !== undefined && m.match.trim() !== '' && Number(m.match) === n);
    } else if (m.kind === 'range') {
      hit = Number.isFinite(n) && (m.from === undefined || n >= m.from) && (m.to === undefined || n <= m.to);
    } else if (m.kind === 'regex') {
      hit = !!m.match && !!safeRegex(m.match)?.test(String(value));
    }
    if (hit) return { text: m.text || undefined, colour: m.colour || undefined };
  }
  return null;
}

/** What a clicked value carries into a data link. */
export interface LinkContext {
  value?: unknown;
  series?: string;
  label?: unknown;
  row?: Record<string, unknown>;
  filters?: Record<string, string[]>;
}

/** Internal routes: one leading slash, no scheme, no "//" host trick. */
const INTERNAL = /^\/(?!\/)[\w\-./~%?=&#+]*$/;

/** A link template is allowed only as https/http or an internal route. Checked before and after filling. */
export function isSafeLinkTemplate(url: unknown): url is string {
  if (typeof url !== 'string' || !url || url.length > 1000) return false;
  const bare = url.replace(/\$\{[^}]*\}/g, 'x');
  return /^https?:\/\/[^\s/]+/i.test(bare) || INTERNAL.test(bare);
}

/** Fills the placeholders, each value URL-encoded. Returns null when the result is not a safe address. */
export function fillLink(url: string, ctx: LinkContext): string | null {
  if (!isSafeLinkTemplate(url)) return null;
  const str = (v: unknown) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join(',') : String(v));
  const out = url.replace(/\$\{([\w.]+)\}/g, (_, key: string) => {
    let raw: unknown = '';
    if (key === 'value') raw = ctx.value;
    else if (key === 'series') raw = ctx.series;
    else if (key === 'label') raw = ctx.label;
    else if (key.startsWith('row.')) raw = ctx.row?.[key.slice(4)];
    else if (key.startsWith('filter.')) raw = ctx.filters?.[key.slice(7)];
    return encodeURIComponent(str(raw));
  });
  return isSafeLinkTemplate(out) ? out : null;
}

// ---------------- checking (server) ----------------

type Bag = Record<string, unknown>;
const isObj = (v: unknown): v is Bag => !!v && typeof v === 'object' && !Array.isArray(v);
const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : undefined) || undefined;
const fin = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const oneOf = <T extends string>(v: unknown, list: readonly T[]) => (list.includes(v as T) ? (v as T) : undefined);
const colour = (v: unknown) => (typeof v === 'string' && HEX.test(v) ? v : undefined);
function list(v: unknown, max: number, what: string): unknown[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max) throw new Error(`A panel can have at most ${max} ${what}`);
  return v;
}

function cleanField(c: unknown): PanelFieldConfig {
  if (!isObj(c)) return {};
  const d = fin(c['decimals']);
  return strip({
    unit: txt(c['unit'], 12),
    decimals: d !== undefined && Number.isInteger(d) && d >= 0 && d <= 6 ? d : undefined,
    min: fin(c['min']),
    max: fin(c['max']),
    displayName: txt(c['displayName'], 100),
    colourMode: oneOf(c['colourMode'], COLOUR_MODES),
    colour: colour(c['colour']),
  });
}

/** Checks and copies every option in PanelVizExtras; unknown keys are dropped. Throws Error with a readable message. */
export function cleanPanelOptions(v: Bag, title: string): PanelVizExtras {
  const out: PanelVizExtras = {};
  const defaults = cleanField(v['defaults']);
  if (Object.keys(defaults).length) out.defaults = defaults;

  const overrides = list(v['overrides'], MAX_OVERRIDES, 'overrides').map((o) => {
    if (!isObj(o)) throw new Error('Each override needs a match and settings');
    const match = oneOf(o['match'], OVERRIDE_MATCHES);
    const value = txt(o['value'], 200);
    if (!match || !value) throw new Error(`An override in "${title}" needs a field to match`);
    if (match === 'regex' && !safeRegex(value)) throw new Error(`The pattern "${value}" in "${title}" is not valid`);
    return { match, value, config: cleanField(o['config']) };
  });
  if (overrides.length) out.overrides = overrides;

  const mappings = list(v['mappings'], MAX_MAPPINGS, 'value mappings').map((m) => {
    if (!isObj(m)) throw new Error('Each value mapping needs a kind');
    const kind = oneOf(m['kind'], MAPPING_KINDS);
    if (!kind) throw new Error('Unknown value mapping');
    const vm: ValueMapping = strip({ text: txt(m['text'], 100), colour: colour(m['colour']) } as PanelFieldConfig) as ValueMapping;
    vm.kind = kind;
    if (kind === 'value' || kind === 'regex') {
      const match = txt(m['match'], 200);
      if (match === undefined) throw new Error(`A value mapping in "${title}" needs a value`);
      if (kind === 'regex' && !safeRegex(match)) throw new Error(`The pattern "${match}" in "${title}" is not valid`);
      vm.match = match;
    } else if (kind === 'range') {
      const from = fin(m['from']), to = fin(m['to']);
      if (from === undefined && to === undefined) throw new Error(`A range mapping in "${title}" needs a start or an end`);
      if (from !== undefined) vm.from = from;
      if (to !== undefined) vm.to = to;
    } else {
      const special = oneOf(m['special'], SPECIAL_VALUES);
      if (!special) throw new Error('Unknown special value');
      vm.special = special;
    }
    return vm;
  });
  if (mappings.length) out.mappings = mappings;

  const links = list(v['links'], MAX_LINKS, 'data links').map((l) => {
    if (!isObj(l) || !isSafeLinkTemplate(l['url'])) throw new Error(`A data link in "${title}" must start with https://, http:// or /`);
    const link: DataLink = { title: txt(l['title'], 80) ?? 'Open', url: l['url'] as string };
    if (l['newTab'] === true) link.newTab = true;
    const field = txt(l['field'], 100);
    if (field) link.field = field;
    return link;
  });
  if (links.length) out.links = links;

  if (isObj(v['legend'])) {
    const lg = v['legend'];
    const values = Array.isArray(lg['values']) ? lg['values'].filter((x): x is LegendValue => LEGEND_VALUES.includes(x as LegendValue)) : [];
    const legend: LegendOptions = {};
    const mode = oneOf(lg['mode'], ['list', 'table', 'hidden'] as const);
    const placement = oneOf(lg['placement'], ['bottom', 'right', 'top'] as const);
    if (mode) legend.mode = mode;
    if (placement) legend.placement = placement;
    if (values.length) legend.values = [...new Set(values)];
    if (Object.keys(legend).length) out.legend = legend;
  }
  const tooltip = oneOf(v['tooltip'], ['single', 'all', 'hidden'] as const);
  if (tooltip) out.tooltip = tooltip;

  if (isObj(v['timeseries'])) {
    const t = v['timeseries'];
    const ts: TimeSeriesOptions = {};
    const draw = oneOf(t['draw'], ['line', 'bars', 'points'] as const);
    const nulls = oneOf(t['nulls'], ['connect', 'gap'] as const);
    const style = oneOf(t['thresholdStyle'], ['off', 'line', 'band'] as const);
    if (draw) ts.draw = draw;
    if (nulls) ts.nulls = nulls;
    if (style) ts.thresholdStyle = style;
    if (t['gradient'] === true) ts.gradient = true;
    if (t['smooth'] === true) ts.smooth = true;
    const right = Array.isArray(t['rightAxis']) ? t['rightAxis'].slice(0, 8).map((s) => txt(s, 100)).filter((s): s is string => !!s) : [];
    if (right.length) ts.rightAxis = right;
    out.timeseries = ts;
  }
  if (isObj(v['bargauge'])) {
    const b = v['bargauge'];
    const bg: BarGaugeOptions = {};
    const mode = oneOf(b['mode'], ['basic', 'gradient', 'segmented'] as const);
    const orientation = oneOf(b['orientation'], ['horizontal', 'vertical'] as const);
    if (mode) bg.mode = mode;
    if (orientation) bg.orientation = orientation;
    out.bargauge = bg;
  }
  if (isObj(v['table'])) {
    const t = v['table'];
    const seen = new Set<string>();
    const columns = list(t['columns'], MAX_TABLE_COLUMNS, 'table columns').flatMap((c) => {
      if (!isObj(c)) return [];
      const field = txt(c['field'], 100);
      if (!field || seen.has(field)) return [];
      seen.add(field);
      const col: TableColumn = { field };
      const w = fin(c['width']);
      if (w !== undefined && w >= 40 && w <= 800) col.width = Math.round(w);
      if (c['hidden'] === true) col.hidden = true;
      const display = oneOf(c['display'], CELL_DISPLAYS);
      if (display && display !== 'text') col.display = display;
      return [col];
    });
    const table: TableOptions = {};
    if (columns.length) table.columns = columns;
    const footer = oneOf(t['footer'], FOOTER_CALCS);
    if (footer) table.footer = footer;
    out.table = table;
  }
  if (isObj(v['dashlist'])) {
    const d = v['dashlist'];
    const dl: DashListOptions = {};
    const show = oneOf(d['show'], ['recent', 'favourites', 'search'] as const);
    if (show) dl.show = show;
    const search = txt(d['search'], 100);
    if (search) dl.search = search;
    const tag = txt(d['tag'], 40)?.replace(/^#/, '');
    if (tag) dl.tag = tag;
    const folderId = txt(d['folderId'], 40);
    if (folderId && /^[\w-]{1,40}$/.test(folderId)) dl.folderId = folderId;
    const limit = fin(d['limit']);
    if (limit !== undefined && Number.isInteger(limit) && limit >= 1 && limit <= 50) dl.limit = limit;
    out.dashlist = dl;
  }
  const repeat = txt(v['repeat'], 30);
  if (repeat && /^[a-z][a-z0-9_]{0,29}$/.test(repeat)) out.repeat = repeat;
  return out;
}
