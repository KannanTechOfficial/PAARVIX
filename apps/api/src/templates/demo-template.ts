/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { DashboardFilter, DashboardPanel, PanelThreshold } from '@paarvix/shared';
import type { MonitoringTemplate } from './monitoring-templates';

/** "Demo data showcase": one dashboard on the built-in demo source, showing most panel types. Nothing to connect. */

const PCT: PanelThreshold[] = [{ value: 0, tone: 'good' }, { value: 70, tone: 'warn' }, { value: 90, tone: 'bad' }];

type Viz = DashboardPanel['viz'];
const panel = (q: Record<string, string>, id: string, title: string, query: string, viz: Viz, role: DashboardPanel['role'], x: number, y: number, w: number, h: number): DashboardPanel =>
  ({ id, title, queryId: q[query], viz, role, section: 'main', x, y, w, h });

export const DEMO: MonitoringTemplate = {
  sourceType: 'demo',
  queries: [
    { key: 'hosts', name: 'Demo · Hosts', kind: 'builder', spec: { table: 'server_metrics', groupBy: ['host'], orderBy: [{ column: 'host', dir: 'asc' }] } },
    { key: 'cpuAvg', name: 'Demo · Average CPU %', kind: 'builder', spec: { table: 'server_metrics', aggregates: [{ fn: 'avg', column: 'cpu_pct', as: 'CPU %' }] } },
    { key: 'reqMax', name: 'Demo · Peak requests per second', kind: 'builder', spec: { table: 'server_metrics', aggregates: [{ fn: 'max', column: 'requests_per_s', as: 'Requests/s' }] } },
    { key: 'errors', name: 'Demo · Error log lines', kind: 'builder', spec: { table: 'logs', filters: [{ column: 'level', op: 'eq', value: 'error' }], aggregates: [{ fn: 'count', as: 'Errors' }] } },
    { key: 'revenue', name: 'Demo · Revenue 2026', kind: 'builder', spec: { table: 'sales', aggregates: [{ fn: 'sum', column: 'revenue', as: 'Revenue' }] } },
    { key: 'walk', name: 'Demo · Random walk', kind: 'builder', spec: { table: 'random_walk' } },
    { key: 'sine', name: 'Demo · Sine waves', kind: 'builder', spec: { table: 'sine_wave', columns: ['time', 'sine', 'noisy'] } },
    {
      key: 'cpu', name: 'Demo · CPU and memory over time', kind: 'builder',
      spec: { table: 'server_metrics', columns: ['time', 'cpu_pct', 'memory_pct'], orderBy: [{ column: 'time', dir: 'asc' }] },
    },
    { key: 'status', name: 'Demo · Service states', kind: 'builder', spec: { table: 'service_status', columns: ['time', 'service', 'state'], orderBy: [{ column: 'time', dir: 'asc' }] } },
    { key: 'byRegion', name: 'Demo · Revenue by region', kind: 'builder', spec: { table: 'sales', groupBy: ['region'], aggregates: [{ fn: 'sum', column: 'revenue', as: 'Revenue' }], orderBy: [{ column: 'Revenue', dir: 'desc' }] } },
    { key: 'byCategory', name: 'Demo · Revenue by category', kind: 'builder', spec: { table: 'sales', groupBy: ['category'], aggregates: [{ fn: 'sum', column: 'revenue', as: 'Revenue' }] } },
    {
      key: 'logs', name: 'Demo · Latest warnings and errors', kind: 'builder',
      spec: { table: 'logs', filters: [{ column: 'level', op: 'in', value: ['warn', 'error'] }], columns: ['time', 'level', 'service', 'message', 'duration_ms'], orderBy: [{ column: 'time', dir: 'desc' }], limit: 200 },
    },
  ],
  dashboards: [
    {
      slug: 'demo-showcase',
      title: 'Demo data showcase',
      description: 'Built-in sample data on most panel types. Change the time range: the time series follow it. Choose a host above.',
      config: (q) => {
        // The host filter narrows the server metrics; other tables have no host column and are left as they are.
        const filters: DashboardFilter[] = [{ id: 'host', label: 'Host', type: 'select', column: 'host', optionsQueryId: q['hosts'] }];
        const panels: DashboardPanel[] = [
          panel(q, 'cpuAvg', 'Average CPU', 'cpuAvg', { type: 'kpi', unit: '%', thresholds: PCT, goodWhen: 'down' }, 'headline', 0, 0, 3, 2),
          panel(q, 'reqMax', 'Peak requests per second', 'reqMax', { type: 'kpi' }, 'headline', 3, 0, 3, 2),
          panel(q, 'errors', 'Error log lines', 'errors', { type: 'kpi', goodWhen: 'down' }, 'headline', 6, 0, 3, 2),
          panel(q, 'revenue', 'Revenue 2026', 'revenue', { type: 'kpi', unit: '₹' }, 'headline', 9, 0, 3, 2),
          panel(q, 'walk', 'Random walk', 'walk', { type: 'timeseries' }, 'story', 0, 2, 12, 4),
          panel(q, 'cpu', 'CPU and memory %', 'cpu', { type: 'timeseries', label: 'time', value: 'cpu_pct', series: ['memory_pct'], unit: '%', thresholds: PCT }, 'supporting', 0, 6, 6, 4),
          panel(q, 'sine', 'Sine wave, clean and noisy', 'sine', { type: 'line', label: 'time', value: 'sine', series: ['noisy'] }, 'supporting', 6, 6, 6, 4),
          panel(q, 'status', 'Service states', 'status', { type: 'state-timeline', label: 'time', column: 'service', value: 'state' }, 'supporting', 0, 10, 12, 4),
          panel(q, 'byRegion', 'Revenue by region (₹)', 'byRegion', { type: 'bar', horizontal: true }, 'supporting', 0, 14, 6, 4),
          panel(q, 'byCategory', 'Revenue by category', 'byCategory', { type: 'donut' }, 'supporting', 6, 14, 6, 4),
          panel(q, 'logs', 'Latest warnings and errors', 'logs', { type: 'table' }, 'detail', 0, 18, 12, 6),
        ];
        return { schemaVersion: 2, sections: [{ id: 'main', title: '' }], panels, filters, time: { default: '6h', refresh: '1m' } };
      },
    },
  ],
  alerts: [],
};
