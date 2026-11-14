/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import * as echarts from 'echarts/core';
import { BarChart, GaugeChart, HeatmapChart, LineChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsCoreOption } from 'echarts/core';
import type { DashboardPanel } from '@paarvix/shared';
import { type ChartKind, type ChartSize, chartOptions } from './chart-theme';
import { formatCell, formatValue, isNumeric } from './format';

/** Every chart type a panel can draw, registered once. Loaded only with the dashboard screens. */
echarts.use([
  BarChart, LineChart, PieChart, GaugeChart, HeatmapChart,
  GridComponent, LegendComponent, TooltipComponent, MarkLineComponent, VisualMapComponent, CanvasRenderer,
]);
export { echarts };

type Row = Record<string, unknown>;
export interface RowsResult { fields: string[]; rows: Row[] }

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
  const series = (panel.viz.series ?? []).filter((s) => s !== value && nums.includes(s));
  const column = panel.viz.column && r?.fields.includes(panel.viz.column)
    ? panel.viz.column
    : r?.fields.find((f) => f !== label && !nums.includes(f)) ?? '';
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
  const rows = (r?.rows ?? []).slice(0, CHART_ROW_CAP);
  const kind = chartKindOf(panel);
  const viz = panel.viz;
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
  return chartOptions({
    kind,
    labels: rows.map((row) => row[f.label]),
    values: rows.map((row) => Number(row[f.value] ?? 0)),
    seriesName: f.value,
    extra: f.series.map((s) => ({ name: s, values: rows.map((row) => Number(row[s] ?? 0)) })),
    stacked: viz.stacked,
    horizontal: viz.horizontal,
    dark: o.dark,
    size: o.size,
    otherLabel: o.otherLabel,
    format: (v) => formatValue(v, viz),
    thresholds: viz.thresholds,
    palette: viz.palette,
    min: viz.min,
    max: viz.max,
    heat,
  });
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
