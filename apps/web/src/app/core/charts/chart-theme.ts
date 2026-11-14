/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { EChartsCoreOption } from 'echarts/core';
import { type PanelThreshold, type ThresholdTone, toneFor } from '@paarvix/shared';
import { formatCell, formatCompact, formatNumber, isIsoDate } from './format';

/**
 * Series colours in an order that stays distinguishable for the common forms of colour blindness:
 * brand blue, teal, orange, then violet, slate and sky.
 */
export const SERIES_COLOURS = ['#1E3A8A', '#0D9488', '#EA580C', '#7C3AED', '#64748B', '#0284C7'];
export const SERIES_COLOURS_DARK = ['#7EA2F2', '#2DD4BF', '#FB923C', '#A78BFA', '#94A3B8', '#38BDF8'];

/**
 * The "safe" palette: the Okabe and Ito set, designed so every colour stays distinct for
 * protanopia, deuteranopia and tritanopia. Yellow is left out of light mode (too pale on white).
 */
export const SAFE_COLOURS = ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#000000'];
export const SAFE_COLOURS_DARK = ['#56B4E9', '#E69F00', '#009E73', '#CC79A7', '#F0E442', '#D55E00', '#FFFFFF'];

/** Threshold colours. Each passes WCAG AA (4.5:1) as text on the panel background. */
export const TONE_COLOURS: Record<ThresholdTone, string> = { good: '#15803D', warn: '#B45309', bad: '#B91C1C' };
export const TONE_COLOURS_DARK: Record<ThresholdTone, string> = { good: '#4ADE80', warn: '#FBBF24', bad: '#F87171' };

export type ChartKind = 'bar' | 'line' | 'area' | 'pie' | 'donut' | 'gauge' | 'heatmap';
export type ChartSize = 'compact' | 'regular' | 'wall';

export interface ChartSeries {
  name: string;
  values: number[];
}

export interface ChartInput {
  kind: ChartKind;
  labels: unknown[];
  values: number[];
  seriesName: string;
  /** More series beside (or stacked on) the first. Bar, line and area only. */
  extra?: ChartSeries[];
  stacked?: boolean;
  horizontal?: boolean;
  dark: boolean;
  size: ChartSize;
  /** Pie: largest slices, the rest folded into one. */
  maxSlices?: number;
  otherLabel?: string;
  /** How numbers are written in labels and tooltips. Default: lakh and crore. */
  format?: (v: number) => string;
  thresholds?: readonly PanelThreshold[];
  palette?: 'brand' | 'safe';
  /** Gauge scale. */
  min?: number;
  max?: number;
  /** Heatmap: grid of [x index, y index, value]. */
  heat?: { x: string[]; y: string[]; cells: [number, number, number][] };
}

export function seriesColours(dark: boolean, palette: 'brand' | 'safe' = 'brand'): string[] {
  if (palette === 'safe') return dark ? SAFE_COLOURS_DARK : SAFE_COLOURS;
  return dark ? SERIES_COLOURS_DARK : SERIES_COLOURS;
}

export function toneColour(tone: ThresholdTone | null, dark: boolean): string | null {
  if (!tone) return null;
  return (dark ? TONE_COLOURS_DARK : TONE_COLOURS)[tone];
}

/** The one chart look used across Paarvix: quiet grid, readable labels, direct values, no 3D. */
export function chartOptions(c: ChartInput): EChartsCoreOption {
  const text = c.dark ? '#CBD5E1' : '#475569';
  const grid = c.dark ? 'rgba(148,163,184,.18)' : '#E8EDF3';
  const colours = seriesColours(c.dark, c.palette);
  const fmt = c.format ?? formatCompact;
  const font = c.size === 'wall' ? 22 : c.size === 'compact' ? 11 : 12;
  const monthly = c.labels.length > 1 && c.labels.every((l) => isIsoDate(l) && String(l).slice(8, 10) === '01');
  // Monthly data reads as "Jul 26, Aug 26" rather than five dates that all start with 01.
  const labels = c.labels.map((l) => (monthly ? new Date(String(l)).toLocaleString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' }) : formatCell(l)));
  const textStyle = { color: text, fontSize: font, fontFamily: "'Inter Variable', Inter, system-ui, sans-serif" };
  const tooltip = {
    backgroundColor: c.dark ? '#0F172A' : '#FFFFFF',
    borderColor: c.dark ? '#334155' : '#E2E8F0',
    textStyle: { color: c.dark ? '#F1F5F9' : '#0F172A', fontSize: 13 },
    valueFormatter: (v: unknown) => (c.format ? c.format(Number(v)) : formatNumber(Number(v))),
  };
  const tone = (v: number) => toneColour(toneFor(v, c.thresholds), c.dark);

  if (c.kind === 'pie' || c.kind === 'donut') {
    const max = c.maxSlices ?? 9;
    const pairs = labels.map((name, i) => ({ name, value: c.values[i] })).sort((a, b) => b.value - a.value);
    const data = pairs.slice(0, max);
    if (pairs.length > max) data.push({ name: c.otherLabel ?? 'Other', value: pairs.slice(max).reduce((s, p) => s + p.value, 0) });
    const outer = c.size === 'compact' ? '74%' : '72%';
    const inner = c.kind === 'pie' ? 0 : c.size === 'compact' ? '46%' : '50%';
    return {
      color: colours,
      textStyle,
      tooltip: { ...tooltip, trigger: 'item' },
      legend: c.size === 'compact' ? { show: false } : { type: 'scroll', bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle },
      series: [{
        type: 'pie',
        radius: [inner, outer],
        center: ['50%', c.size === 'compact' ? '50%' : '46%'],
        padAngle: 1,
        itemStyle: { borderRadius: 4, borderColor: c.dark ? '#0B1220' : '#FFFFFF', borderWidth: 2 },
        label: { color: text, fontSize: font, formatter: '{b}\n{d}%', overflow: 'truncate', width: c.size === 'wall' ? 260 : 120 },
        labelLine: { lineStyle: { color: grid } },
        data,
      }],
    };
  }

  if (c.kind === 'gauge') {
    const min = c.min ?? 0;
    const max = c.max ?? 100;
    const value = c.values[c.values.length - 1] ?? 0;
    const span = max - min || 1;
    // Bands from the thresholds; with none, one quiet track filled in the brand colour.
    const sorted = [...(c.thresholds ?? [])].sort((a, b) => a.value - b.value);
    const neutral = c.dark ? '#334155' : '#E2E8F0';
    const bands: [number, string][] = [];
    sorted.forEach((t, i) => {
      const from = Math.min(1, Math.max(0, (t.value - min) / span));
      if (i === 0 && from > 0) bands.push([from, neutral]);
      const next = sorted[i + 1];
      const to = next ? Math.min(1, Math.max(0, (next.value - min) / span)) : 1;
      bands.push([to, toneColour(t.tone, c.dark)!]);
    });
    if (!bands.length) bands.push([1, neutral]);
    const width = c.size === 'wall' ? 28 : c.size === 'compact' ? 12 : 16;
    return {
      textStyle,
      tooltip: { ...tooltip, trigger: 'item' },
      series: [{
        type: 'gauge',
        min, max,
        startAngle: 210, endAngle: -30,
        radius: '92%',
        center: ['50%', '58%'],
        progress: { show: !sorted.length, width, itemStyle: { color: colours[0] } },
        axisLine: { lineStyle: { width, color: bands } },
        pointer: sorted.length ? { width: width / 3, length: '60%', itemStyle: { color: text } } : { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: { show: c.size !== 'compact', distance: width + 6, color: text, fontSize: font - 1, formatter: (v: number) => formatCompact(v) },
        anchor: { show: !!sorted.length, size: width / 1.5, itemStyle: { color: text } },
        title: { show: false },
        detail: {
          valueAnimation: true, offsetCenter: [0, sorted.length ? '38%' : '6%'], fontSize: font * 2.2, fontWeight: 700,
          color: tone(value) ?? (c.dark ? '#F1F5F9' : '#0F172A'), formatter: (v: number) => fmt(v),
        },
        data: [{ value, name: c.seriesName }],
      }],
    };
  }

  if (c.kind === 'heatmap' && c.heat) {
    const heat = c.heat;
    const values = heat.cells.map((cell) => cell[2]);
    const lo = values.length ? Math.min(...values) : 0;
    const hi = values.length ? Math.max(...values) : 1;
    const sorted = [...(c.thresholds ?? [])].sort((a, b) => a.value - b.value);
    const visualMap = sorted.length
      ? {
          type: 'piecewise', show: c.size !== 'compact', orient: 'horizontal', left: 'center', bottom: 0, textStyle,
          pieces: sorted.map((t, i) => ({ gte: t.value, lt: sorted[i + 1]?.value, color: toneColour(t.tone, c.dark)!, label: `≥ ${fmt(t.value)}` })),
          outOfRange: { color: c.dark ? '#334155' : '#E2E8F0' },
        }
      : {
          type: 'continuous', min: lo, max: hi === lo ? lo + 1 : hi, show: c.size !== 'compact', orient: 'horizontal', left: 'center', bottom: 0,
          itemHeight: 120, textStyle, formatter: (v: number) => fmt(v),
          // One hue, light to dark: it reads by lightness, so it works without colour vision.
          inRange: { color: c.dark ? ['#1E293B', '#7EA2F2'] : ['#EFF4FF', '#1E3A8A'] },
        };
    return {
      textStyle,
      tooltip: {
        ...tooltip, trigger: 'item',
        formatter: (p: { value: [number, number, number] }) => `${heat.y[p.value[1]]} · ${heat.x[p.value[0]]}<br/><b>${fmt(p.value[2])}</b>`,
      },
      grid: { left: 4, right: 12, top: 8, bottom: c.size === 'compact' ? 4 : 40, containLabel: true },
      xAxis: { type: 'category', data: heat.x, axisTick: { show: false }, axisLine: { lineStyle: { color: grid } }, axisLabel: { color: text, fontSize: font, hideOverlap: true, overflow: 'truncate', width: 90 } },
      yAxis: { type: 'category', data: heat.y, axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: text, fontSize: font, overflow: 'truncate', width: 110 } },
      visualMap,
      series: [{
        type: 'heatmap', name: c.seriesName, data: heat.cells,
        itemStyle: { borderColor: c.dark ? '#0B1220' : '#FFFFFF', borderWidth: 2, borderRadius: 3 },
        label: { show: heat.x.length * heat.y.length <= 60, fontSize: font - 1, formatter: (p: { value: [number, number, number] }) => fmt(p.value[2]) },
      }],
    };
  }

  // Bar, line and area: one category axis, one or more series.
  const many = labels.length > (c.size === 'compact' ? 6 : 12);
  const all: ChartSeries[] = [{ name: c.seriesName, values: c.values }, ...(c.extra ?? [])];
  const multi = all.length > 1;
  const isBar = c.kind === 'bar';
  const horizontal = isBar && !!c.horizontal;
  const stacked = !!c.stacked && multi && (isBar || c.kind === 'area');
  const category = {
    type: 'category',
    data: labels,
    inverse: horizontal, // first row at the top, as it reads in the table
    axisTick: { show: false },
    axisLine: { lineStyle: { color: grid } },
    axisLabel: { color: text, fontSize: font, hideOverlap: true, overflow: 'truncate', width: horizontal ? (c.size === 'wall' ? 260 : 120) : c.size === 'wall' ? 200 : 90 },
  };
  const valueAxis = {
    type: 'value',
    splitNumber: c.size === 'compact' ? 3 : 4,
    axisLabel: { color: text, fontSize: font, formatter: (v: number) => formatCompact(v) },
    splitLine: { lineStyle: { color: grid } },
  };
  // Threshold lines on line and area charts, so the reader sees where "good" starts.
  const markLine = !isBar && c.thresholds?.length
    ? {
        silent: true, symbol: 'none',
        label: { color: text, fontSize: font - 1, formatter: (p: { value: number }) => fmt(p.value) },
        data: c.thresholds.map((t) => ({ yAxis: t.value, lineStyle: { color: toneColour(t.tone, c.dark), type: 'dashed', width: 1.5 } })),
      }
    : undefined;
  const radius = horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0];
  return {
    color: colours,
    textStyle,
    tooltip: { ...tooltip, trigger: 'axis', axisPointer: { type: isBar ? 'shadow' : 'line', shadowStyle: { color: c.dark ? 'rgba(148,163,184,.08)' : 'rgba(30,58,138,.05)' } } },
    legend: multi && c.size !== 'compact' ? { type: 'scroll', top: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle } : undefined,
    grid: { left: 4, right: horizontal ? 40 : 12, top: multi && c.size !== 'compact' ? 32 : isBar && !many && !horizontal ? 28 : 12, bottom: 4, containLabel: true },
    xAxis: horizontal ? valueAxis : category,
    yAxis: horizontal ? category : valueAxis,
    series: all.map((s, si) => ({
      type: isBar ? 'bar' : 'line',
      name: s.name,
      stack: stacked ? 'total' : undefined,
      // With thresholds, a single bar series is coloured bar by bar.
      data: isBar && !multi && c.thresholds?.length
        ? s.values.map((v) => ({ value: v, itemStyle: tone(v) ? { color: tone(v)! } : undefined }))
        : s.values,
      barMaxWidth: c.size === 'wall' ? 96 : 44,
      itemStyle: { borderRadius: isBar && (!stacked || si === all.length - 1) ? radius : 0 },
      smooth: !isBar ? 0.25 : undefined,
      symbol: 'circle',
      symbolSize: c.size === 'wall' ? 12 : 6,
      showSymbol: !isBar && labels.length <= 40,
      lineStyle: !isBar ? { width: c.size === 'wall' ? 5 : 2.5 } : undefined,
      areaStyle: c.kind === 'area'
        ? { opacity: stacked ? (c.dark ? 0.5 : 0.35) : c.dark ? 0.28 : 0.18 }
        : c.kind === 'line' && !multi ? { opacity: c.dark ? 0.16 : 0.08 } : undefined,
      markLine: si === 0 ? markLine : undefined,
      // Direct labels on a short single-series bar chart, so nobody has to read the axis.
      label: isBar && !many && !multi
        ? { show: true, position: horizontal ? 'right' : 'top', color: text, fontSize: font, formatter: (p: { value: number }) => fmt(p.value) }
        : undefined,
    })),
  };
}
