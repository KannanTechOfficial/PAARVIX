/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import * as echarts from 'echarts/core';
import { BarChart, CustomChart, GaugeChart, HeatmapChart, LineChart, PieChart, ScatterChart } from 'echarts/charts';
import {
  AriaComponent, AxisPointerComponent, GridComponent, LegendComponent, MarkAreaComponent, MarkLineComponent, TooltipComponent, VisualMapComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';
import type { DashboardPanel } from '@paarvix/shared';
import { type ChartKind, type ChartSize, chartOptions } from './chart-theme';
import { formatCell, formatValue, isNumeric } from './format';
import {
  applyFieldConfig, applyLegendTooltip, barGaugeOptions, configOf, displayValue, formatWith, stateTimelineOptions, statusHistoryOptions, timeSeriesOptions,
} from './panel-charts-extra';

/** Every chart type a panel can draw, registered once. Loaded only with the dashboard screens. */
echarts.use([
  BarChart, LineChart, PieChart, GaugeChart, HeatmapChart, ScatterChart, CustomChart,
  GridComponent, LegendComponent, TooltipComponent, MarkLineComponent, MarkAreaComponent, VisualMapComponent, AxisPointerComponent, AriaComponent,
  CanvasRenderer,
]);
export { echarts };

type Row = Record<string, unknown>;
export interface RowsResult { fields: string[]; rows: Row[]; timeSeries?: boolean }

/** Most series a time-series chart draws. */
const MAX_TIME_SERIES = 20;

/** Columns whose sampled values are all numbers (or empty). */
export function numberFields(r: RowsResult | null): string[] {
  if (!r) return [];
  const sample = r.rows.slice(0, 50);
  return r.fields.filter((f) => sample.length > 0 && sample.every((row) => row[f] === null || row[f] === undefined || isNumeric(row[f])));
}

/** The panel's value and label columns: what the author picked, or a sensible guess. */
export function panelFields(panel: DashboardPanel, r: RowsResult | null) {
  const nums = numberFields(r);
  const want = panel.viz.value;
  const value = want && nums.includes(want) ? want : nums[nums.length - 1] ?? '';
  let label = '';
  if (r) {
    const wantLabel = panel.viz.label;
    label = wantLabel && r.fields.includes(wantLabel) ? wantLabel : r.fields.find((f) => !nums.includes(f)) ?? r.fields[0] ?? '';
  }
  // A time series result (Prometheus) has one column per series, named by its labels: all of them are drawn.
  if (r?.timeSeries && !panel.viz.series?.length && !panel.viz.value) {
    const all = r.fields.slice(1).filter((f) => nums.includes(f));
    return { value: all[0] ?? '', label: r.fields[0], series: all.slice(1, MAX_TIME_SERIES), column: '', numbers: nums };
  }
  const series = (panel.viz.series ?? []).filter((s) => s !== value && nums.includes(s));
  const column = panel.viz.column && r?.fields.includes(panel.viz.column)
    ? panel.viz.column
    : r?.fields.find((f) => f !== label && !nums.includes(f)) ?? '';
  // A state timeline's state may be text, so its value column is not limited to numbers.
  const stateTypes = panel.viz.type === 'state-timeline' || panel.viz.type === 'status-history';
  if (stateTypes && want && r?.fields.includes(want)) return { value: want, label, series, column, numbers: nums };
  return { value, label, series, column, numbers: nums };
}

export function chartKindOf(panel: DashboardPanel): ChartKind {
  const t = panel.viz.type;
  return t === 'line' || t === 'area' || t === 'pie' || t === 'donut' || t === 'gauge' || t === 'heatmap' ? t : 'bar';
}

/** Charted rows are capped; the table and the exports keep every row. */
export const CHART_ROW_CAP = 500;

export function panelChartOptions(
  panel: DashboardPanel,
  r: RowsResult | null,
  o: { dark: boolean; size: ChartSize; otherLabel: string },
): EChartsCoreOption {
  const f = panelFields(panel, r);
  const viz = panel.viz;
  const x = { dark: o.dark, size: o.size };
  if (viz.type === 'timeseries') return applyLegendTooltip(timeSeriesOptions(panel, r, f, x), panel, r, o.size);
  if (viz.type === 'bargauge') return applyLegendTooltip(barGaugeOptions(panel, r, f, x), panel, r, o.size);
  if (viz.type === 'state-timeline') return applyLegendTooltip(stateTimelineOptions(panel, r, f.label, f.column, x), panel, r, o.size);
  if (viz.type === 'status-history') return applyLegendTooltip(statusHistoryOptions(panel, r, f.label, f.column, x), panel, r, o.size);
  const rows = (r?.rows ?? []).slice(0, CHART_ROW_CAP);
  const kind = chartKindOf(panel);
  const cfg = configOf(viz, r, f.value);
  const custom = viz.defaults || viz.overrides?.length || viz.mappings?.length;
  let heat: { x: string[]; y: string[]; cells: [number, number, number][] } | undefined;
  if (kind === 'heatmap') {
    const x: string[] = [], y: string[] = [];
    const cells: [number, number, number][] = [];
    for (const row of rows) {
      const xs = formatCell(row[f.label]), ys = formatCell(row[f.column]);
      let xi = x.indexOf(xs), yi = y.indexOf(ys);
      if (xi < 0) xi = x.push(xs) - 1;
      if (yi < 0) yi = y.push(ys) - 1;
      cells.push([xi, yi, Number(row[f.value] ?? 0)]);
    }
    heat = { x, y, cells };
  }
  const opt = chartOptions({
    kind,
    labels: r?.timeSeries || hasClockTimes(rows.map((row) => row[f.label])) ? timeLabels(rows.map((row) => String(row[f.label] ?? ''))) : rows.map((row) => row[f.label]),
    values: rows.map((row) => Number(row[f.value] ?? 0)),
    seriesName: f.value,
    extra: f.series.map((s) => ({ name: s, values: rows.map((row) => Number(row[s] ?? 0)) })),
    stacked: viz.stacked,
    horizontal: viz.horizontal,
    dark: o.dark,
    size: o.size,
    otherLabel: o.otherLabel,
    format: custom ? (v) => (kind === 'gauge' ? displayValue(v, viz, cfg) : formatWith(v, cfg, viz.numberFormat)) : (v) => formatValue(v, viz),
    min: cfg.min ?? viz.min,
    max: cfg.max ?? viz.max,
    thresholds: viz.thresholds,
    palette: viz.palette,
    heat,
  });
  if (kind === 'pie' || kind === 'donut' || kind === 'gauge' || kind === 'heatmap') return applyLegendTooltip(opt, panel, r, o.size);
  return applyLegendTooltip(applyFieldConfig(opt, panel, r, [f.value, ...f.series], o.dark), panel, r, o.size);
}

/** One sentence for screen readers: what the chart shows and its range. The full data is in the table view. */
export function chartSummary(panel: DashboardPanel, r: RowsResult | null, typeName: string): string {
  if (!r?.rows.length) return `${typeName}: ${panel.title}`;
  const f = panelFields(panel, r);
  const values = r.rows.map((row) => Number(row[f.value])).filter(Number.isFinite);
  if (!values.length) return `${typeName}: ${panel.title}`;
  const fmt = (v: number) => formatValue(v, panel.viz);
  return `${typeName}: ${panel.title}. ${r.rows.length} × ${f.value}, ${fmt(Math.min(...values))} – ${fmt(Math.max(...values))}.`;
}

/** Times on a chart axis: 14:05 within a day, 14-11 14:05 across days, in the viewer's time zone. */
function timeLabels(iso: string[]): string[] {
  const times = iso.map((t) => new Date(t));
  const span = times.length > 1 ? times[times.length - 1].getTime() - times[0].getTime() : 0;
  const p = (n: number) => String(n).padStart(2, '0');
  return times.map((d) => (Number.isNaN(d.getTime()) ? '' : span > 86_400_000 ? `${p(d.getDate())}-${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}` : `${p(d.getHours())}:${p(d.getMinutes())}`));
}

/** Labels that are moments in a day (not plain dates stored at midnight), so they read better as clock times. */
function hasClockTimes(labels: unknown[]): boolean {
  if (labels.length < 2) return false;
  const iso = labels.map((l) => String(l ?? ''));
  return iso.every((l) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(l)) && iso.some((l) => !/T00:00:00/.test(l));
}
