/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { DEMO } from './demo-template';
import type { DashboardConfig, DashboardFilter, DashboardPanel, PanelThreshold, PromQueryOptions, QuerySpec } from '@paarvix/shared';

/**
 * Monitoring templates built on standard node_exporter metric names (and the built-in website checks).
 * Prometheus scrape jobs for node_exporter are expected to have "node" in their job name (job="node" in the example).
 */

export interface TemplateQuery {
  key: string;
  name: string;
  kind: 'promql' | 'builder';
  expr?: string;
  prom?: PromQueryOptions;
  spec?: QuerySpec;
}

export interface TemplateAlert {
  name: string;
  query: string;
  column: string;
  operator: 'gt' | 'lt';
  threshold: number;
  forMinutes: number;
  intervalMinutes: number;
}

export interface TemplateDashboard {
  slug: string;
  title: string;
  description: string;
  config: (q: Record<string, string>, dashboards: Record<string, string>) => DashboardConfig;
}

export interface MonitoringTemplate {
  /** The data source type the template needs. */
  sourceType: 'prometheus' | 'uptime' | 'demo';
  queries: TemplateQuery[];
  dashboards: TemplateDashboard[];
  alerts: TemplateAlert[];
}

const NODE_JOB = 'job=~".*node.*"';
const S = 'instance=~"{{server}}"';
const FS = 'fstype!~"tmpfs|overlay|squashfs|ramfs"';
const NIC = 'device!~"lo|veth.*|docker.*|br-.*|virbr.*"';
const PCT: PanelThreshold[] = [{ value: 0, tone: 'good' }, { value: 70, tone: 'warn' }, { value: 90, tone: 'bad' }];
const range = (legend?: string): PromQueryOptions => ({ mode: 'range', ...(legend && { legend }) });
const instant = (valueName?: string): PromQueryOptions => ({ mode: 'instant', ...(valueName && { valueName }) });

type Viz = DashboardPanel['viz'];
const panel = (q: Record<string, string>, id: string, title: string, query: string, viz: Viz, role: DashboardPanel['role'], x: number, y: number, w: number, h: number): DashboardPanel =>
  ({ id, title, queryId: q[query], viz, role, section: 'main', x, y, w, h });

export const SERVERS: MonitoringTemplate = {
  sourceType: 'prometheus',
  queries: [
    { key: 'servers', name: 'Servers · List of servers', kind: 'promql', expr: `group by (instance) (up{${NODE_JOB}})`, prom: { mode: 'instant', labels: ['instance'] } },
    { key: 'status', name: 'Server · Status (1 up, 0 down)', kind: 'promql', expr: `max(up{${NODE_JOB},${S}})`, prom: instant() },
    { key: 'uptimeDays', name: 'Server · Uptime in days', kind: 'promql', expr: `max((time() - node_boot_time_seconds{${S}}) / 86400)`, prom: instant() },
    { key: 'cpuNow', name: 'Server · CPU % now', kind: 'promql', expr: `max(100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle",${S}}[5m]))))`, prom: instant() },
    { key: 'memNow', name: 'Server · Memory % now', kind: 'promql', expr: `max(100 * (1 - node_memory_MemAvailable_bytes{${S}} / node_memory_MemTotal_bytes{${S}}))`, prom: instant() },
    { key: 'diskNow', name: 'Server · Fullest disk %', kind: 'promql', expr: `max(100 * (1 - node_filesystem_avail_bytes{${S},${FS}} / node_filesystem_size_bytes{${S},${FS}}))`, prom: instant() },
    { key: 'loadNow', name: 'Server · Load (1 min)', kind: 'promql', expr: `max(node_load1{${S}})`, prom: instant() },
    { key: 'cpu', name: 'Server · CPU % over time', kind: 'promql', expr: `100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle",${S}}[{{range.window}}])))`, prom: range('{instance}') },
    { key: 'mem', name: 'Server · Memory % over time', kind: 'promql', expr: `100 * (1 - node_memory_MemAvailable_bytes{${S}} / node_memory_MemTotal_bytes{${S}})`, prom: range('{instance}') },
    { key: 'disk', name: 'Server · Disk % used by mount', kind: 'promql', expr: `100 * (1 - node_filesystem_avail_bytes{${S},${FS}} / node_filesystem_size_bytes{${S},${FS}})`, prom: range('{instance} {mountpoint}') },
    {
      key: 'net', name: 'Server · Network bits per second', kind: 'promql',
      expr: `label_replace(sum by (instance) (rate(node_network_receive_bytes_total{${S},${NIC}}[{{range.window}}])) * 8, "direction", "in", "", "") or label_replace(sum by (instance) (rate(node_network_transmit_bytes_total{${S},${NIC}}[{{range.window}}])) * 8, "direction", "out", "", "")`,
      prom: range('{instance} {direction}'),
    },
    { key: 'load', name: 'Server · Load average', kind: 'promql', expr: `{__name__=~"node_load1|node_load5|node_load15",${S}}`, prom: range('{instance} {__name__}') },
    { key: 'fleetUp', name: 'Fleet · Servers up', kind: 'promql', expr: `count(up{${NODE_JOB}} == 1) or vector(0)`, prom: instant('Servers up') },
    { key: 'fleetDown', name: 'Fleet · Servers down', kind: 'promql', expr: `count(up{${NODE_JOB}} == 0) or vector(0)`, prom: instant('Servers down') },
    {
      key: 'fleet', name: 'Fleet · All servers', kind: 'promql', expr: `up{${NODE_JOB}}`,
      prom: {
        mode: 'instant', labels: ['instance', 'job'], valueName: 'Status', valueMap: { '1': 'Up', '0': 'Down' }, joinLabel: 'instance',
        columns: [
          { as: 'CPU %', expr: '100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])))' },
          { as: 'Memory %', expr: '100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)' },
          { as: 'Disk %', expr: `max by (instance) (100 * (1 - node_filesystem_avail_bytes{${FS}} / node_filesystem_size_bytes{${FS}}))` },
          { as: 'Load', expr: 'node_load1' },
          { as: 'Uptime (days)', expr: '(time() - node_boot_time_seconds) / 86400' },
        ],
      },
    },
    { key: 'alertDown', name: 'Alert · Servers down', kind: 'promql', expr: `count(up{${NODE_JOB}} == 0) or vector(0)`, prom: instant() },
    { key: 'alertCpu', name: 'Alert · Highest CPU %', kind: 'promql', expr: 'max(100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m]))))', prom: instant() },
    { key: 'alertDisk', name: 'Alert · Fullest disk %', kind: 'promql', expr: `max(100 * (1 - node_filesystem_avail_bytes{${FS}} / node_filesystem_size_bytes{${FS}}))`, prom: instant() },
  ],
  dashboards: [
    {
      slug: 'server-overview',
      title: 'Server overview',
      description: 'CPU, memory, disk, network, load and uptime for one server. Choose the server above.',
      config: (q) => {
        const filters: DashboardFilter[] = [{ id: 'server', label: 'Server', type: 'select', optionsQueryId: q['servers'] }];
        const panels: DashboardPanel[] = [
          panel(q, 'status', 'Status', 'status', { type: 'kpi', thresholds: [{ value: 0, tone: 'bad' }, { value: 1, tone: 'good' }] }, 'headline', 0, 0, 2, 2),
          panel(q, 'uptime', 'Uptime', 'uptimeDays', { type: 'kpi', unit: 'days' }, 'headline', 2, 0, 2, 2),
          panel(q, 'cpuNow', 'CPU', 'cpuNow', { type: 'kpi', unit: '%', thresholds: PCT, goodWhen: 'down' }, 'headline', 4, 0, 2, 2),
          panel(q, 'memNow', 'Memory', 'memNow', { type: 'kpi', unit: '%', thresholds: PCT, goodWhen: 'down' }, 'headline', 6, 0, 2, 2),
          panel(q, 'diskNow', 'Fullest disk', 'diskNow', { type: 'kpi', unit: '%', thresholds: PCT, goodWhen: 'down' }, 'headline', 8, 0, 2, 2),
          panel(q, 'loadNow', 'Load', 'loadNow', { type: 'kpi' }, 'headline', 10, 0, 2, 2),
          panel(q, 'cpu', 'CPU % over time', 'cpu', { type: 'line', unit: '%', thresholds: PCT }, 'story', 0, 2, 12, 4),
          panel(q, 'mem', 'Memory % over time', 'mem', { type: 'area', unit: '%' }, 'supporting', 0, 6, 6, 4),
          panel(q, 'disk', 'Disk % used', 'disk', { type: 'line', unit: '%' }, 'supporting', 6, 6, 6, 4),
          panel(q, 'net', 'Network (bits per second)', 'net', { type: 'line' }, 'supporting', 0, 10, 6, 4),
          panel(q, 'load', 'Load average', 'load', { type: 'line' }, 'supporting', 6, 10, 6, 4),
        ];
        return { schemaVersion: 2, sections: [{ id: 'main', title: '' }], panels, filters, time: { default: '1h', refresh: '30s' } };
      },
    },
    {
      slug: 'server-fleet',
      title: 'Server fleet',
      description: 'Every server at a glance. Select a server to open its overview.',
      config: (q, d) => {
        const panels: DashboardPanel[] = [
          panel(q, 'up', 'Servers up', 'fleetUp', { type: 'kpi', goodWhen: 'up' }, 'headline', 0, 0, 6, 2),
          panel(q, 'down', 'Servers down', 'fleetDown', { type: 'kpi', thresholds: [{ value: 0, tone: 'good' }, { value: 1, tone: 'bad' }] }, 'headline', 6, 0, 6, 2),
          panel(q, 'fleet', 'All servers', 'fleet', {
            type: 'table', value: 'CPU %', thresholds: PCT,
            overrides: ['CPU %', 'Memory %', 'Disk %'].map((value) => ({ match: 'name' as const, value, config: { colourMode: 'thresholds' as const } })),
            links: [{ title: 'Open overview', url: `/d/${d['server-overview']}?f.server=\${row.instance}`, field: 'instance' }],
          }, 'detail', 0, 2, 12, 8),
        ];
        return { schemaVersion: 2, sections: [{ id: 'main', title: '' }], panels, filters: [], time: { default: '15m', refresh: '30s' } };
      },
    },
  ],
  alerts: [
    { name: 'Server down', query: 'alertDown', column: 'value', operator: 'gt', threshold: 0, forMinutes: 2, intervalMinutes: 1 },
    { name: 'CPU above 90% for 5 minutes', query: 'alertCpu', column: 'value', operator: 'gt', threshold: 90, forMinutes: 5, intervalMinutes: 1 },
    { name: 'Disk above 90%', query: 'alertDisk', column: 'value', operator: 'gt', threshold: 90, forMinutes: 10, intervalMinutes: 5 },
  ],
};

export const UPTIME: MonitoringTemplate = {
  sourceType: 'uptime',
  queries: [
    { key: 'sites', name: 'Uptime · Websites', kind: 'builder', spec: { table: 'checks', groupBy: ['name'], orderBy: [{ column: 'name', dir: 'asc' }] } },
    { key: 'up', name: 'Uptime · Websites up', kind: 'builder', spec: { table: 'checks', filters: [{ column: 'up', op: 'eq', value: 1 }], aggregates: [{ fn: 'count', as: 'Up' }] } },
    { key: 'down', name: 'Uptime · Websites down', kind: 'builder', spec: { table: 'checks', filters: [{ column: 'up', op: 'eq', value: 0 }], aggregates: [{ fn: 'count', as: 'Down' }] } },
    { key: 'cert', name: 'Uptime · Fewest certificate days left', kind: 'builder', spec: { table: 'checks', aggregates: [{ fn: 'min', column: 'tls_days_left', as: 'Days left' }] } },
    {
      key: 'list', name: 'Uptime · All websites', kind: 'builder',
      spec: { table: 'checks', columns: ['name', 'status', 'status_code', 'latency_ms', 'uptime_24h', 'tls_days_left', 'last_checked', 'url'], orderBy: [{ column: 'name', dir: 'asc' }] },
    },
    {
      key: 'latency', name: 'Uptime · Response time', kind: 'builder',
      spec: { table: 'results', columns: ['time', 'latency_ms'], orderBy: [{ column: 'time', dir: 'asc' }], limit: 10000 },
    },
    { key: 'avgLatency', name: 'Uptime · Average response by website', kind: 'builder', spec: { table: 'results', groupBy: ['name'], aggregates: [{ fn: 'avg', column: 'latency_ms', as: 'Average ms' }], orderBy: [{ column: 'Average ms', dir: 'desc' }] } },
  ],
  dashboards: [
    {
      slug: 'website-uptime',
      title: 'Website uptime',
      description: 'Status, response time and certificate expiry of the websites on the Website checks page.',
      config: (q) => {
        const filters: DashboardFilter[] = [{ id: 'site', label: 'Website', type: 'select', column: 'name', optionsQueryId: q['sites'] }];
        const panels: DashboardPanel[] = [
          panel(q, 'up', 'Websites up', 'up', { type: 'kpi', goodWhen: 'up' }, 'headline', 0, 0, 4, 2),
          panel(q, 'down', 'Websites down', 'down', { type: 'kpi', thresholds: [{ value: 0, tone: 'good' }, { value: 1, tone: 'bad' }] }, 'headline', 4, 0, 4, 2),
          panel(q, 'cert', 'Fewest certificate days left', 'cert', { type: 'kpi', unit: 'days', thresholds: [{ value: 0, tone: 'bad' }, { value: 14, tone: 'warn' }, { value: 30, tone: 'good' }] }, 'headline', 8, 0, 4, 2),
          panel(q, 'latency', 'Response time (ms), last 24 hours', 'latency', { type: 'line', label: 'time', value: 'latency_ms' }, 'story', 0, 2, 12, 4),
          panel(q, 'avg', 'Average response by website (ms)', 'avgLatency', { type: 'bar', horizontal: true }, 'supporting', 0, 6, 12, 4),
          panel(q, 'list', 'All websites', 'list', { type: 'table', value: 'latency_ms', thresholds: [{ value: 0, tone: 'good' }, { value: 1000, tone: 'warn' }, { value: 3000, tone: 'bad' }] }, 'detail', 0, 10, 12, 6),
        ];
        return { schemaVersion: 2, sections: [{ id: 'main', title: '' }], panels, filters, time: { refresh: '1m' } };
      },
    },
  ],
  alerts: [
    { name: 'Certificate expires within 14 days', query: 'cert', column: 'Days left', operator: 'lt', threshold: 14, forMinutes: 0, intervalMinutes: 60 },
    { name: 'Website down', query: 'down', column: 'Down', operator: 'gt', threshold: 0, forMinutes: 2, intervalMinutes: 1 },
  ],
};

export const MONITORING: Record<string, MonitoringTemplate> = { servers: SERVERS, uptime: UPTIME, demo: DEMO };
