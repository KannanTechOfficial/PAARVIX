/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import type { DashboardFilter } from './filters';
import type { PanelVizExtras } from './field-config';
import type { PanelExpression, PanelMerge, PanelQuery, PanelQueryOptions } from './panel-queries';
import type { WeekStart } from './time-range';

/** How a panel shows its query's result. */
export type PanelVizType =
  | 'kpi' | 'bar' | 'line' | 'area' | 'pie' | 'donut' | 'gauge' | 'heatmap' | 'table' | 'text' | 'image' | 'iframe'
  | 'timeseries' | 'bargauge' | 'state-timeline' | 'status-history' | 'dashlist';

/** Charts drawn from a query's rows. */
export const CHART_VIZ_TYPES: readonly PanelVizType[] = ['bar', 'line', 'area', 'pie', 'donut', 'gauge', 'heatmap', 'timeseries', 'bargauge', 'state-timeline', 'status-history'];

/** Charts with a time axis: their crosshair and tooltip move together on one dashboard. */
export const TIME_VIZ_TYPES: readonly PanelVizType[] = ['timeseries', 'state-timeline', 'line', 'area'];

/** Panels that show their own content and run no query. */
export const STATIC_VIZ_TYPES: readonly PanelVizType[] = ['text', 'image', 'iframe', 'dashlist'];

export const needsQuery = (type: PanelVizType): boolean => !STATIC_VIZ_TYPES.includes(type);

/** How a value is judged against a threshold: good, needs attention, bad. */
export type ThresholdTone = 'good' | 'warn' | 'bad';

/** From this value upwards (until the next threshold), the value takes this tone. */
export interface PanelThreshold {
  value: number;
  tone: ThresholdTone;
}

export const MAX_THRESHOLDS = 5;
/** Uploaded images are kept inside the dashboard, so they must stay small. */
export const MAX_IMAGE_DATA_URL = 400_000;

/**
 * What a panel is for. Every device arranges panels by role, so the author decides once:
 * headline numbers first and largest, the main chart next, supporting charts smaller,
 * detail tables last (behind a sheet on a phone), notes as plain text.
 */
export type PanelRole = 'headline' | 'story' | 'supporting' | 'detail' | 'note';

export interface PanelViz extends PanelVizExtras {
  type: PanelVizType;
  /** Column used for labels (charts). Empty means the first text column. */
  label?: string;
  /** Column used for values (charts, KPI). Empty means the first number column. */
  value?: string;
  /** Plain text, for text panels only. */
  text?: string;
  /** Unit shown with a KPI value, e.g. "%" or "₹". */
  unit?: string;
  /**
   * Whether a rise is good news ("up", e.g. fees collected) or bad news ("down", e.g. students
   * below 75%). Colours the change green or red. Absent means neutral: no judgement is shown.
   */
  goodWhen?: 'up' | 'down';
  /** Bar, line, area: more number columns drawn as extra series next to (or on top of) the first. */
  series?: string[];
  /** Bar and area: stack the series instead of drawing them side by side. */
  stacked?: boolean;
  /** Bar: bars run left to right, which suits long labels. */
  horizontal?: boolean;
  /** compact: 12.5 L and 2.87 Cr (Indian lakh and crore). full: 12,50,000. Default compact. */
  numberFormat?: 'compact' | 'full';
  /** brand: Paarvix colours. safe: a palette chosen for every common kind of colour blindness. */
  palette?: 'brand' | 'safe';
  /** Colour values by range: KPI value, bar colours, gauge bands, heatmap cells, line guide lines. */
  thresholds?: PanelThreshold[];
  /** Gauge: the scale. Defaults 0 to 100. */
  min?: number;
  max?: number;
  /** Heatmap: the second category column (rows of the grid); label is the columns. */
  column?: string;
  /** Image: an https address or an uploaded image (data: URL, PNG, JPEG, WebP or GIF). */
  src?: string;
  /** Image: text for people who cannot see it. Required. */
  alt?: string;
  /** Image: fit inside the panel, or fill and crop. */
  fit?: 'contain' | 'cover';
  /** Embedded page: an https address on a domain the admin allows. */
  url?: string;
}

/** One block on a dashboard. Position is on a 12-column grid and sets reading order. */
export interface DashboardPanel {
  id: string;
  title: string;
  /**
   * Saved query the server runs for this panel. Absent for text panels.
   * Since multiple queries: kept as the first saved query in `queries`, so older readers still work.
   */
  queryId?: string;
  /** The panel's queries, A, B, C... When absent, `queryId` is query A. See panel-queries.ts. */
  queries?: PanelQuery[];
  /** Calculations over the queries' results, worked out on the server. */
  expressions?: PanelExpression[];
  /** How several results become the one the panel draws. */
  merge?: PanelMerge;
  /** Max data points, minimum interval, the panel's own time and a time shift. */
  queryOptions?: PanelQueryOptions;
  viz: PanelViz;
  /** Present from schema version 2. */
  role?: PanelRole;
  /** Section id. Present from schema version 2. */
  section?: string;
  /** Always ask the source, even when it keeps results in the query cache. */
  noCache?: boolean;
  /** Shown as a tooltip beside the title. Plain text. */
  description?: string;
  /** Draw the panel without its card background and border. */
  transparent?: boolean;
  /** Links in the panel's header (not to be confused with viz.links, which follow a clicked value). */
  links?: PanelLink[];
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A named group of panels: a tab on a phone, a heading on a laptop, one screen on a TV. */
export interface DashboardSection {
  id: string;
  title: string;
  /** Repeat the whole section once per value chosen in this multi-choice filter. */
  repeat?: string;
}

/** A link in a panel's header. */
export interface PanelLink {
  title: string;
  url: string;
  newTab?: boolean;
}

/**
 * A link shown above the dashboard: to the dashboards carrying a tag (a menu), or to an address.
 * keepTime and keepFilters carry the current time range and filter values along.
 */
export interface DashboardLink {
  kind: 'dashboards' | 'url';
  title: string;
  /** kind "dashboards": the tag to list. */
  tag?: string;
  /** kind "url": an https or http address, or a path in Paarvix such as /dashboards/... */
  url?: string;
  keepTime?: boolean;
  keepFilters?: boolean;
  newTab?: boolean;
}

export const MAX_DASHBOARD_LINKS = 10;
export const MAX_PANEL_LINKS = 5;

/** Links may go to the web (http, https) or to a path inside Paarvix. Never javascript:, data: or a protocol-relative "//host". */
export function isSafeLinkUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !url || url.length > 2000 || /[\s\u0000-\u001f\u007f]/.test(url)) return false;
  if (url.startsWith('/')) return !url.startsWith('//') && !url.startsWith('/\\');
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Stored in Dashboard.config. Older versions are upgraded on load, so saved dashboards never break. */
export interface DashboardConfig {
  schemaVersion: 1 | 2;
  sections?: DashboardSection[];
  panels: DashboardPanel[];
  /** Filters shown above the panels. See filters.ts. */
  filters?: DashboardFilter[];
  /** Present when the dashboard shows the time range picker. See time-range.ts. */
  time?: DashboardTimeConfig;
  /** Links shown above the panels. */
  links?: DashboardLink[];
}

export interface DashboardTimeConfig {
  /** The range used when the address has none, e.g. "1h". */
  default?: string;
  /** Auto-refresh used when the address has none, e.g. "30s". */
  refresh?: string;
  /** "browser" (the viewer's own), "UTC", or a zone such as "Asia/Kolkata". Absent: the viewer's own. */
  timezone?: string;
  /** For "this week" and "last week". Absent: Monday. */
  weekStart?: WeekStart;
}

export const DASHBOARD_COLUMNS = 12;
export const MAX_PANELS = 40;
export const MAX_SECTIONS = 12;

export const PANEL_VIZ_TYPES: PanelVizType[] = [
  'kpi', 'bar', 'line', 'area', 'pie', 'donut', 'gauge', 'heatmap', 'table', 'text', 'image', 'iframe',
  'timeseries', 'bargauge', 'state-timeline', 'status-history', 'dashlist',
];
export const THRESHOLD_TONES: ThresholdTone[] = ['good', 'warn', 'bad'];

/** The tone for a value: the highest threshold the value reaches. None below the first. */
export function toneFor(value: number, thresholds: readonly PanelThreshold[] | undefined): ThresholdTone | null {
  if (!thresholds?.length || !Number.isFinite(value)) return null;
  let tone: ThresholdTone | null = null;
  for (const t of [...thresholds].sort((a, b) => a.value - b.value)) if (value >= t.value) tone = t.tone;
  return tone;
}

/** Node and browsers both have URL; this package builds without DOM or Node types. */
declare const URL: new (input: string) => { protocol: string; hostname: string; username: string; password: string };

const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

/** Images may come from https, or be uploaded (no SVG: it can carry scripts). */
export function isSafeImageSrc(src: unknown): src is string {
  if (typeof src !== 'string' || !src) return false;
  if (src.startsWith('data:')) return src.length <= MAX_IMAGE_DATA_URL && IMAGE_DATA_URL.test(src);
  try {
    return new URL(src).protocol === 'https:' && src.length <= 2000;
  } catch {
    return false;
  }
}

/** A domain as an admin types it: "example.com" or "*.example.com". */
export const EMBED_DOMAIN = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const MAX_EMBED_DOMAINS = 50;

/** An embedded page is allowed only over https and only on a domain the admin listed. */
export function isEmbedAllowed(url: unknown, domains: readonly string[]): boolean {
  if (typeof url !== 'string' || url.length > 2000) return false;
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    host = u.hostname.toLowerCase();
  } catch {
    return false;
  }
  return domains.some((d) => {
    const dom = d.toLowerCase();
    if (dom.startsWith('*.')) return host.endsWith(dom.slice(1)) && host.length > dom.length - 1;
    return host === dom;
  });
}
export const PANEL_ROLES: PanelRole[] = ['headline', 'story', 'supporting', 'detail', 'note'];

export function emptyDashboardConfig(): DashboardConfig {
  return { schemaVersion: 2, sections: [{ id: 'main', title: '' }], panels: [] };
}

/** The role a panel gets when the author has not chosen one. */
export function defaultRole(type: PanelVizType, isFirstChart = false): PanelRole {
  if (type === 'kpi') return 'headline';
  if (type === 'text' || type === 'dashlist') return 'note';
  if (type === 'table') return 'detail';
  if (type === 'gauge' || type === 'image' || type === 'iframe' || type === 'heatmap' || type === 'bargauge') return 'supporting';
  return isFirstChart ? 'story' : 'supporting';
}

/** Reading order: top to bottom, then left to right, as laid out in the editor. */
export function byReadingOrder(a: DashboardPanel, b: DashboardPanel): number {
  return a.y - b.y || a.x - b.x;
}

/**
 * Brings any stored config to the current version. Version 1 had no sections or roles:
 * everything goes into one untitled section, and roles follow the panel type, with the
 * first chart as the main story.
 */
export function upgradeDashboardConfig(raw: DashboardConfig | null | undefined): DashboardConfig & { schemaVersion: 2; sections: DashboardSection[]; filters: DashboardFilter[] } {
  const panels = [...(raw?.panels ?? [])];
  const sections = raw?.sections?.length ? raw.sections : [{ id: 'main', title: '' }];
  const known = new Set(sections.map((s) => s.id));
  const storyTaken = new Set<string>();
  const ordered = [...panels].sort(byReadingOrder);
  const upgraded = ordered.map((p) => {
    const section = p.section && known.has(p.section) ? p.section : sections[0].id;
    let role = p.role;
    if (!role) {
      const isChart = CHART_VIZ_TYPES.includes(p.viz.type) && p.viz.type !== 'gauge' && p.viz.type !== 'heatmap';
      role = defaultRole(p.viz.type, isChart && !storyTaken.has(section));
    }
    if (role === 'story') storyTaken.add(section);
    return { ...p, section, role };
  });
  return {
    schemaVersion: 2, sections, panels: upgraded, filters: raw?.filters ?? [],
    ...(raw?.time && { time: raw.time }),
    ...(raw?.links?.length && { links: raw.links }),
  };
}
