/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * The deeper panels: time series, bar gauge, state timeline and status history, plus the field
 * settings (unit, decimals, display name, colour), legends and tooltips shared by every chart.
 * Loaded only with the dashboard screens, like panel-chart.ts.
 */

import type { EChartsCoreOption } from 'echarts/core';
import {
  type DashboardPanel, type PanelFieldConfig, type FieldKind, type LegendValue, type PanelViz, fieldConfigFor, mapValue, toneFor,
} from '@paarvix/shared';
import { type ChartSize, seriesColours, toneColour } from './chart-theme';
import { formatCell, formatCompact, isIsoDate, isNumeric, withUnit } from './format';

type Row = Record<string, unknown>;
export interface Rows { fields: string[]; rows: Row[] }
export interface ExtraOpts { dark: boolean; size: ChartSize }

const CAP = 2000;

/** What kind of column this is, from a sample of its values. */
export function fieldKind(r: Rows | null, field: string): FieldKind {
  const sample = (r?.rows ?? []).slice(0, 30).map((row) => row[field]).filter((v) => v !== null && v !== undefined && v !== '');
  if (sample.length && sample.every(isIsoDate)) return 'time';
  if (sample.length && sample.every(isNumeric)) return 'number';
  return 'text';
}

/** One column's settings: panel defaults, then overrides. */
export function configOf(viz: PanelViz, r: Rows | null, field: string): PanelFieldConfig {
  return fieldConfigFor(field, fieldKind(r, field), viz);
}

/** A number written with a field's unit and decimals; compact (lakh, crore) unless "full" or decimals are set. */
export function formatWith(v: number, cfg: PanelFieldConfig, numberFormat?: 'compact' | 'full'): string {
  if (!Number.isFinite(v)) return '—';
  let text: string;
  if (cfg.decimals !== undefined) {
    text = numberFormat !== 'full' && Math.abs(v) >= 1e5
      ? formatCompact(v)
      : new Intl.NumberFormat('en-IN', { minimumFractionDigits: cfg.decimals, maximumFractionDigits: cfg.decimals }).format(v);
  } else {
    text = numberFormat === 'full' ? new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(v) : formatCompact(v);
  }
  return withUnit(text, cfg.unit);
}

/** A value as the reader sees it: a value mapping's text first, else the formatted number or cell. */
export function displayValue(v: unknown, viz: PanelViz, cfg: PanelFieldConfig): string {
  const m = mapValue(v, viz.mappings);
  if (m?.text) return m.text;
  if (isNumeric(v)) return formatWith(Number(v), cfg, viz.numberFormat);
  return formatCell(v);
}

/** A value's colour: mapping, then the field's colour mode. Null means the default. */
export function valueColour(v: unknown, viz: PanelViz, cfg: PanelFieldConfig, dark: boolean, index = 0): string | null {
  const m = mapValue(v, viz.mappings);
  if (m?.colour) return m.colour;
  const mode = cfg.colourMode ?? (viz.thresholds?.length ? 'thresholds' : undefined);
  if (mode === 'fixed' && cfg.colour) return cfg.colour;
  if (mode === 'thresholds' && isNumeric(v)) return toneColour(toneFor(Number(v), viz.thresholds), dark);
  if (mode === 'palette') { const c = seriesColours(dark, viz.palette); return c[index % c.length]; }
  return null;
}

export function displayName(viz: PanelViz, r: Rows | null, field: string): string {
  return configOf(viz, r, field).displayName || field;
}

// ---------------- legends and tooltips ----------------

export function stat(values: number[], which: LegendValue): number {
  const v = values.filter(Number.isFinite);
  if (!v.length) return NaN;
  switch (which) {
    case 'last': return v[v.length - 1];
    case 'min': return Math.min(...v);
    case 'max': return Math.max(...v);
    case 'total': return v.reduce((a, b) => a + b, 0);
    default: return v.reduce((a, b) => a + b, 0) / v.length;
  }
}

export interface LegendRow { name: string; colour: string; stats: string[] }

/** Rows for a legend drawn as a table under the chart. */
export function legendTable(panel: DashboardPanel, r: Rows | null, fields: string[], dark: boolean): LegendRow[] {
  const viz = panel.viz;
  const which = viz.legend?.values ?? ['last', 'max'];
  const colours = seriesColours(dark, viz.palette);
  return fields.map((f, i) => {
    const cfg = configOf(viz, r, f);
    const values = (r?.rows ?? []).map((row) => (row[f] === null || row[f] === undefined ? NaN : Number(row[f])));
    return {
      name: cfg.displayName || f,
      colour: (cfg.colourMode === 'fixed' && cfg.colour) || colours[i % colours.length],
      stats: which.map((w) => formatWith(stat(values, w), cfg, viz.numberFormat)),
    };
  });
}

/**
 * Applies the panel's legend and tooltip choices to finished chart options. A table legend is drawn by
 * the viewer in HTML (readable by screen readers), so the chart's own legend is hidden for it.
 */
export function applyLegendTooltip(opt: EChartsCoreOption, panel: DashboardPanel, r: Rows | null, size: ChartSize): EChartsCoreOption {
  const viz = panel.viz;
  const o = opt as Record<string, unknown>;
  const mode = viz.legend?.mode;
  const series = (o['series'] as { name?: string; data?: unknown[] }[] | undefined) ?? [];
  if (mode === 'hidden' || mode === 'table') o['legend'] = { show: false };
  else if (mode === 'list' || viz.legend?.values?.length || viz.legend?.placement) {
    const placement = viz.legend?.placement ?? 'top';
    const values = viz.legend?.values ?? [];
    const prev = (o['legend'] as Record<string, unknown> | undefined) ?? {};
    const textStyle = (o['textStyle'] as Record<string, unknown> | undefined) ?? {};
    o['legend'] = {
      ...prev, show: true, type: 'scroll', icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle,
      ...(placement === 'right' ? { orient: 'vertical', right: 0, top: 'middle' } : placement === 'bottom' ? { bottom: 0, left: 'center' } : { top: 0, left: 'center' }),
      formatter: values.length
        ? (name: string) => {
            const s = series.find((x) => x.name === name);
            const nums = (s?.data ?? []).map((d) => Number(Array.isArray(d) ? d[1] : d && typeof d === 'object' ? (d as { value: unknown }).value : d));
            return `${name}  ${values.map((w) => `${w}: ${formatCompact(stat(nums, w))}`).join('  ')}`;
          }
        : undefined,
    };
    const grid = o['grid'] as Record<string, unknown> | undefined;
    if (grid) {
      if (placement === 'right') o['grid'] = { ...grid, right: size === 'compact' ? 110 : 180 };
      else if (placement === 'bottom') o['grid'] = { ...grid, top: 12, bottom: 32 };
      else o['grid'] = { ...grid, top: 32 };
    }
  }
  const tip = viz.tooltip;
  const t = o['tooltip'] as Record<string, unknown> | undefined;
  if (tip === 'hidden') o['tooltip'] = { show: false };
  else if (tip && t && t['trigger'] !== undefined) {
    // single: the one series under the pointer. all: every series at that point.
    if (t['trigger'] === 'axis' && tip === 'single') o['tooltip'] = { ...t, trigger: 'item' };
    if (t['trigger'] === 'item' && tip === 'all' && o['xAxis']) o['tooltip'] = { ...t, trigger: 'axis' };
  }
  void r;
  return opt;
}

/** Display names and fixed colours on any bar, line or area chart's series. */
export function applyFieldConfig(opt: EChartsCoreOption, panel: DashboardPanel, r: Rows | null, fields: string[], dark: boolean): EChartsCoreOption {
  const viz = panel.viz;
  if (!viz.defaults && !viz.overrides?.length) return opt;
  const series = (opt as { series?: Record<string, unknown>[] }).series;
  if (!Array.isArray(series)) return opt;
  series.forEach((s, i) => {
    const field = fields[i];
    if (!field) return;
    const cfg = configOf(viz, r, field);
    if (cfg.displayName) s['name'] = cfg.displayName;
    const c = seriesColour(cfg, i, viz, dark);
    if (c) s['itemStyle'] = { ...((s['itemStyle'] as object) ?? {}), color: c };
    if (c && s['lineStyle']) s['lineStyle'] = { ...(s['lineStyle'] as object), color: typeof c === 'string' ? c : undefined };
  });
  return opt;
}

type Paint = string | { type: 'linear'; x: number; y: number; x2: number; y2: number; colorStops: { offset: number; color: string }[] };

function seriesColour(cfg: PanelFieldConfig, i: number, viz: PanelViz, dark: boolean, horizontal = false): Paint | null {
  const base = cfg.colour ?? seriesColours(dark, viz.palette)[i % 6];
  if (cfg.colourMode === 'fixed' && cfg.colour) return cfg.colour;
  if (cfg.colourMode === 'gradient') {
    return { type: 'linear', x: 0, y: horizontal ? 0 : 1, x2: horizontal ? 1 : 0, y2: 0, colorStops: [{ offset: 0, color: fade(base, 0.35) }, { offset: 1, color: base }] };
  }
  return null;
}

function fade(hex: string, alpha: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`;
}

// ---------------- shared look ----------------

function look(o: ExtraOpts) {
  const text = o.dark ? '#CBD5E1' : '#475569';
  const grid = o.dark ? 'rgba(148,163,184,.18)' : '#E8EDF3';
  const font = o.size === 'wall' ? 22 : o.size === 'compact' ? 11 : 12;
  return {
    text, grid, font,
    textStyle: { color: text, fontSize: font, fontFamily: "'Inter Variable', Inter, system-ui, sans-serif" },
    tooltip: {
      backgroundColor: o.dark ? '#0F172A' : '#FFFFFF',
      borderColor: o.dark ? '#334155' : '#E2E8F0',
      textStyle: { color: o.dark ? '#F1F5F9' : '#0F172A', fontSize: 13 },
    },
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ---------------- time series ----------------

/** Lines, bars or points per series over time, with gaps or joined nulls, a second axis and threshold lines or bands. */
export function timeSeriesOptions(panel: DashboardPanel, r: Rows | null, f: { label: string; value: string; series: string[] }, o: ExtraOpts): EChartsCoreOption {
  const viz = panel.viz;
  const ts = viz.timeseries ?? {};
  const L = look(o);
  const rows = (r?.rows ?? []).slice(0, CAP);
  const isTime = rows.length > 0 && rows.every((row) => isIsoDate(row[f.label]));
  const fields = [f.value, ...f.series].filter(Boolean);
  const right = new Set(ts.rightAxis ?? []);
  const hasRight = fields.some((x) => right.has(x));
  const colours = seriesColours(o.dark, viz.palette);
  const leftCfg = configOf(viz, r, fields.find((x) => !right.has(x)) ?? f.value);
  const rightCfg = configOf(viz, r, fields.find((x) => right.has(x)) ?? f.value);
  const axis = (cfg: PanelFieldConfig, side: 'left' | 'right', showSplit: boolean) => ({
    type: 'value', position: side, min: cfg.min, max: cfg.max, splitNumber: o.size === 'compact' ? 3 : 4,
    axisLabel: { color: L.text, fontSize: L.font, formatter: (v: number) => withUnit(formatCompact(v), cfg.unit) },
    splitLine: { show: showSplit, lineStyle: { color: L.grid } },
  });
  const sorted = [...(viz.thresholds ?? [])].sort((a, b) => a.value - b.value);
  const style = ts.thresholdStyle ?? (sorted.length ? 'line' : 'off');
  const draw = ts.draw ?? 'line';
  const series = fields.map((field, i) => {
    const cfg = configOf(viz, r, field);
    const colour = (cfg.colourMode === 'fixed' && cfg.colour) || colours[i % colours.length];
    const data = rows.map((row) => {
      const raw = row[field];
      const y = raw === null || raw === undefined || raw === '' ? null : Number(raw);
      return isTime ? [String(row[f.label]), y] : y;
    });
    return {
      type: draw === 'bars' ? 'bar' : draw === 'points' ? 'scatter' : 'line',
      name: cfg.displayName || field,
      yAxisIndex: right.has(field) ? 1 : 0,
      stack: viz.stacked && fields.length > 1 && !right.has(field) ? 'total' : undefined,
      data,
      connectNulls: ts.nulls === 'connect',
      smooth: ts.smooth ? 0.3 : undefined,
      showSymbol: draw === 'points' || rows.length <= 40,
      symbolSize: draw === 'points' ? (o.size === 'wall' ? 12 : 7) : 5,
      itemStyle: { color: colour },
      lineStyle: draw === 'line' ? { width: o.size === 'wall' ? 4 : 2, color: colour } : undefined,
      barMaxWidth: 32,
      areaStyle: ts.gradient && draw === 'line'
        ? { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: fade(colour, o.dark ? 0.45 : 0.3) }, { offset: 1, color: fade(colour, 0) }] } }
        : undefined,
      markLine: i === 0 && style === 'line' && sorted.length
        ? { silent: true, symbol: 'none', label: { color: L.text, fontSize: L.font - 1 }, data: sorted.map((t) => ({ yAxis: t.value, lineStyle: { color: toneColour(t.tone, o.dark), type: 'dashed', width: 1.5 } })) }
        : undefined,
      markArea: i === 0 && style === 'band' && sorted.length
        ? { silent: true, data: sorted.map((t, ti) => [{ yAxis: t.value, itemStyle: { color: fade(toneColour(t.tone, o.dark)!, o.dark ? 0.16 : 0.1) } }, { yAxis: sorted[ti + 1]?.value ?? leftCfg.max ?? 'max' }]) }
        : undefined,
    };
  });
  return {
    textStyle: L.textStyle,
    tooltip: {
      ...L.tooltip, trigger: 'axis', axisPointer: { type: 'cross', label: { show: false }, lineStyle: { color: L.text } },
      valueFormatter: (v: unknown) => (v === null || v === undefined ? '—' : formatWith(Number(v), leftCfg, viz.numberFormat)),
    },
    legend: fields.length > 1 && o.size !== 'compact' ? { type: 'scroll', top: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: L.textStyle } : { show: false },
    grid: { left: 4, right: hasRight ? 8 : 16, top: fields.length > 1 && o.size !== 'compact' ? 32 : 12, bottom: 4, containLabel: true },
    xAxis: isTime
      ? { type: 'time', axisLine: { lineStyle: { color: L.grid } }, axisLabel: { color: L.text, fontSize: L.font, hideOverlap: true }, splitLine: { show: false } }
      : { type: 'category', data: rows.map((row) => formatCell(row[f.label])), axisTick: { show: false }, axisLine: { lineStyle: { color: L.grid } }, axisLabel: { color: L.text, fontSize: L.font, hideOverlap: true } },
    yAxis: hasRight ? [axis(leftCfg, 'left', true), axis(rightCfg, 'right', false)] : [axis(leftCfg, 'left', true)],
    series,
  };
}

// ---------------- bar gauge ----------------

/** One bar per row (or per series when there is a single row), filled against a scale. */
export function barGaugeOptions(panel: DashboardPanel, r: Rows | null, f: { label: string; value: string; series: string[] }, o: ExtraOpts): EChartsCoreOption {
  const viz = panel.viz;
  const L = look(o);
  const rows = (r?.rows ?? []).slice(0, 50);
  const bg = viz.bargauge ?? {};
  const vertical = bg.orientation === 'vertical';
  // A single row with several number columns: one bar per column. Otherwise one bar per row.
  const perSeries = rows.length === 1 && f.series.length > 0;
  const items = perSeries
    ? [f.value, ...f.series].map((field) => ({ name: displayName(viz, r, field), field, value: Number(rows[0][field] ?? 0) }))
    : rows.map((row) => ({ name: formatCell(row[f.label]), field: f.value, value: Number(row[f.value] ?? 0) }));
  const cfg0 = configOf(viz, r, f.value);
  const min = cfg0.min ?? viz.min ?? 0;
  const max = cfg0.max ?? viz.max ?? Math.max(min + 1, ...items.map((i) => i.value));
  const track = o.dark ? '#1E293B' : '#EEF2F7';
  const colours = seriesColours(o.dark, viz.palette);
  const data = items.map((it, i) => {
    const cfg = configOf(viz, r, it.field);
    const tone = valueColour(it.value, viz, cfg, o.dark, i);
    const base = tone ?? (cfg.colourMode === 'palette' ? colours[i % colours.length] : colours[0]);
    const color: Paint = bg.mode === 'gradient'
      ? { type: 'linear', x: 0, y: vertical ? 1 : 0, x2: vertical ? 0 : 1, y2: 0, colorStops: [{ offset: 0, color: fade(base, 0.3) }, { offset: 1, color: base }] }
      : base;
    return { value: it.value, itemStyle: { color, borderRadius: 3 }, label: displayValue(it.value, viz, cfg) };
  });
  const segmented = bg.mode === 'segmented';
  const category = {
    type: 'category', data: items.map((i) => i.name), inverse: !vertical, axisTick: { show: false }, axisLine: { show: false },
    axisLabel: { color: L.text, fontSize: L.font, overflow: 'truncate', width: vertical ? 80 : o.size === 'wall' ? 260 : 120 },
  };
  const value = { type: 'value', min, max, show: false };
  return {
    textStyle: L.textStyle,
    tooltip: { ...L.tooltip, trigger: 'item', formatter: (p: { name: string; dataIndex: number }) => `${esc(p.name)}<br/><b>${esc(data[p.dataIndex].label)}</b>` },
    grid: { left: 4, right: vertical ? 4 : 72, top: vertical ? 28 : 4, bottom: 4, containLabel: true },
    xAxis: vertical ? category : value,
    yAxis: vertical ? value : category,
    series: [{
      type: 'bar', data, barMaxWidth: o.size === 'wall' ? 48 : 22, barCategoryGap: '30%',
      showBackground: true, backgroundStyle: { color: track, borderRadius: 3 },
      ...(segmented ? { itemStyle: { decal: { symbol: 'rect', dashArrayX: [6, 2], dashArrayY: [1, 0], color: 'rgba(0,0,0,0)', backgroundColor: undefined } } } : {}),
      label: {
        show: true, position: vertical ? 'top' : 'right', color: L.text, fontSize: L.font, fontWeight: 600,
        formatter: (p: { dataIndex: number }) => data[p.dataIndex].label,
      },
    }],
    aria: segmented ? { enabled: true, decal: { show: true } } : undefined,
  };
}

// ---------------- state timeline and status history ----------------

/** The column holding the state: the author's value column, or the last column that is neither time nor entity. */
export function stateField(panel: DashboardPanel, r: Rows | null, label: string, column: string): string {
  const want = panel.viz.value;
  if (want && r?.fields.includes(want)) return want;
  return [...(r?.fields ?? [])].reverse().find((x) => x !== label && x !== column) ?? '';
}

interface StateCell { entity: number; start: number; end: number; raw: unknown; text: string; colour: string }

function stateCells(panel: DashboardPanel, r: Rows | null, label: string, column: string, o: ExtraOpts, fixedWidth: boolean) {
  const viz = panel.viz;
  const field = stateField(panel, r, label, column);
  const cfg = configOf(viz, r, field);
  const rows = (r?.rows ?? []).slice(0, CAP);
  const isTime = rows.length > 0 && rows.every((row) => isIsoDate(row[label]));
  const times: (string | number)[] = [];
  const timeKey = (row: Row) => (isTime ? Date.parse(String(row[label])) : formatCell(row[label]));
  for (const row of rows) { const k = timeKey(row); if (!times.includes(k)) times.push(k); }
  if (isTime) (times as number[]).sort((a, b) => a - b);
  const entities: string[] = [];
  const palette = seriesColours(o.dark, viz.palette);
  const states: string[] = [];
  const colourOf = (raw: unknown) => {
    const c = valueColour(raw, viz, cfg, o.dark);
    if (c) return c;
    const key = formatCell(raw);
    let i = states.indexOf(key);
    if (i < 0) i = states.push(key) - 1;
    return palette[i % palette.length];
  };
  const byEntity = new Map<string, { t: number; raw: unknown }[]>();
  for (const row of rows) {
    const e = column ? formatCell(row[column]) : field;
    if (!byEntity.has(e)) { byEntity.set(e, []); entities.push(e); }
    const ti = times.indexOf(timeKey(row));
    byEntity.get(e)!.push({ t: ti, raw: row[field] });
  }
  const cells: StateCell[] = [];
  entities.forEach((e, ei) => {
    const list = byEntity.get(e)!.sort((a, b) => a.t - b.t);
    list.forEach((p, i) => {
      const end = fixedWidth ? p.t + 1 : list[i + 1]?.t ?? times.length;
      const prev = cells[cells.length - 1];
      const text = displayValue(p.raw, viz, cfg);
      // A timeline joins a run of the same state into one bar.
      if (!fixedWidth && prev && prev.entity === ei && prev.text === text && prev.end === p.t) { prev.end = end; return; }
      cells.push({ entity: ei, start: p.t, end, raw: p.raw, text, colour: colourOf(p.raw) });
    });
  });
  const timeLabels = times.map((t) => (isTime ? formatCell(new Date(t as number).toISOString()) : String(t)));
  return { cells, entities, timeLabels };
}

interface RenderApi { coord(v: number[]): number[]; size(v: number[]): number[]; value(i: number): number; style(): Record<string, unknown> }

function stateChart(panel: DashboardPanel, r: Rows | null, label: string, column: string, o: ExtraOpts, grid: boolean): EChartsCoreOption {
  const L = look(o);
  const { cells, entities, timeLabels } = stateCells(panel, r, label, column, o, grid);
  const gap = grid ? 2 : 0;
  return {
    textStyle: L.textStyle,
    tooltip: {
      ...L.tooltip, trigger: 'item',
      formatter: (p: { dataIndex: number }) => {
        const c = cells[p.dataIndex];
        const span = grid || c.end - c.start <= 1 ? timeLabels[c.start] : `${timeLabels[c.start]} – ${timeLabels[Math.min(c.end, timeLabels.length) - 1]}`;
        return `${esc(entities[c.entity])} · ${esc(span ?? '')}<br/><b>${esc(c.text)}</b>`;
      },
    },
    grid: { left: 4, right: 12, top: 8, bottom: 4, containLabel: true },
    xAxis: {
      type: 'value', min: 0, max: Math.max(1, timeLabels.length), interval: Math.max(1, Math.ceil(timeLabels.length / 6)),
      axisLine: { lineStyle: { color: L.grid } }, splitLine: { show: false },
      axisLabel: { color: L.text, fontSize: L.font, hideOverlap: true, formatter: (v: number) => timeLabels[v] ?? '' },
    },
    yAxis: {
      type: 'category', data: entities, inverse: true, axisTick: { show: false }, axisLine: { show: false },
      axisLabel: { color: L.text, fontSize: L.font, overflow: 'truncate', width: 110 },
    },
    series: [{
      type: 'custom',
      encode: { x: [1, 2], y: 0 },
      data: cells.map((c) => [c.entity, c.start, c.end]),
      renderItem: (_: unknown, api: RenderApi) => {
        const from = api.coord([api.value(1), api.value(0)]);
        const to = api.coord([api.value(2), api.value(0)]);
        const h = api.size([0, 1])[1] * (grid ? 0.86 : 0.7);
        return { type: 'rect', shape: { x: from[0] + gap / 2, y: from[1] - h / 2, width: Math.max(1, to[0] - from[0] - gap), height: h, r: grid ? 3 : 2 }, style: api.style() };
      },
      itemStyle: { color: (p: { dataIndex: number }) => cells[p.dataIndex].colour },
      label: {
        show: !grid && o.size !== 'compact', position: 'inside', color: '#FFFFFF', fontSize: L.font - 1, overflow: 'truncate',
        formatter: (p: { dataIndex: number }) => cells[p.dataIndex].text,
      },
    }],
  };
}

/** States over time per entity, a run of the same state as one bar (e.g. server up/down). */
export function stateTimelineOptions(panel: DashboardPanel, r: Rows | null, label: string, column: string, o: ExtraOpts): EChartsCoreOption {
  return stateChart(panel, r, label, column, o, false);
}

/** A grid: one cell per entity per time bucket (e.g. attendance present/absent by day). */
export function statusHistoryOptions(panel: DashboardPanel, r: Rows | null, label: string, column: string, o: ExtraOpts): EChartsCoreOption {
  return stateChart(panel, r, label, column, o, true);
}
