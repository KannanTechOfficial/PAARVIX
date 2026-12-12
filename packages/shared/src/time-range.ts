/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * The dashboard time range: the window that time-aware panels (Prometheus, and SQL through
 * {{range.from}} and {{range.to}}) look at. It travels in the address as `t` and auto-refresh as `refresh`.
 *
 * A value is a preset ("15m", "1h", "6h", "24h", "7d") or a custom window "<from ms>..<to ms>".
 */
export const TIME_PRESETS = ['15m', '1h', '6h', '24h', '7d'] as const;
export type TimePreset = (typeof TIME_PRESETS)[number];

/**
 * Calendar ranges, worked out in the dashboard's time zone. "fy" is the Indian financial year
 * (1 April to 31 March), "fq" its quarter (Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar).
 */
export const CALENDAR_PRESETS = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'this_fq', 'last_fq', 'this_fy', 'last_fy'] as const;
export type CalendarPreset = (typeof CALENDAR_PRESETS)[number];

/** Which day a week starts on, for "this week" and "last week". */
export type WeekStart = 'monday' | 'sunday' | 'saturday';
export const WEEK_STARTS: readonly WeekStart[] = ['monday', 'sunday', 'saturday'];

/** The zone used when a dashboard names none and the browser's is unknown. Paarvix is India-first. */
export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
/** The reserved key carrying the viewer's browser time zone with each panel request. */
export const TZ_KEY = '$tz';

export interface TimeOptions {
  /** An IANA zone such as "Asia/Kolkata", or "UTC". */
  timeZone?: string;
  weekStart?: WeekStart;
}

/** Whether this runtime knows the zone. */
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
/** The wall clock in a zone at an instant: year, month (0-11), day, weekday (0 = Sunday). */
function wallClock(ms: number, tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' });
    formatters.set(tz, f);
  }
  const p: Record<string, string> = {};
  for (const part of f.formatToParts(new Date(ms))) p[part.type] = part.value;
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p['weekday']);
  return { y: Number(p['year']), m: Number(p['month']) - 1, d: Number(p['day']), h: Number(p['hour']) % 24, mi: Number(p['minute']), s: Number(p['second']), wd };
}

/** The zone's offset from UTC at an instant, in ms. */
function offsetMs(ms: number, tz: string): number {
  const w = wallClock(ms, tz);
  return Date.UTC(w.y, w.m, w.d, w.h, w.mi, w.s) - Math.floor(ms / 1000) * 1000;
}

/** The instant of local midnight on a calendar day in a zone. Month may be out of range (it rolls over). */
export function zonedMidnight(y: number, m: number, d: number, tz: string): number {
  const guess = Date.UTC(y, m, d);
  const first = guess - offsetMs(guess, tz);
  // Once more, in case the offset changes between the guess and the answer (summer time).
  return guess - offsetMs(first, tz);
}

/** A calendar preset as a window in epoch ms. The current period ends now. */
export function resolveCalendarPreset(preset: CalendarPreset, now: number, opts: TimeOptions = {}): { from: number; to: number } {
  const tz = isTimeZone(opts.timeZone) ? opts.timeZone : DEFAULT_TIME_ZONE;
  const w = wallClock(now, tz);
  const at = (y: number, m: number, d: number) => zonedMidnight(y, m, d, tz);
  const startDay = { monday: 1, sunday: 0, saturday: 6 }[opts.weekStart ?? 'monday'];
  const back = (w.wd - startDay + 7) % 7;
  const fy = w.m >= 3 ? w.y : w.y - 1;
  const qStart = w.m - ((((w.m - 3) % 3) + 3) % 3);
  switch (preset) {
    case 'today': return { from: at(w.y, w.m, w.d), to: now };
    case 'yesterday': return { from: at(w.y, w.m, w.d - 1), to: at(w.y, w.m, w.d) };
    case 'this_week': return { from: at(w.y, w.m, w.d - back), to: now };
    case 'last_week': return { from: at(w.y, w.m, w.d - back - 7), to: at(w.y, w.m, w.d - back) };
    case 'this_month': return { from: at(w.y, w.m, 1), to: now };
    case 'last_month': return { from: at(w.y, w.m - 1, 1), to: at(w.y, w.m, 1) };
    case 'this_fq': return { from: at(w.y, qStart, 1), to: now };
    case 'last_fq': return { from: at(w.y, qStart - 3, 1), to: at(w.y, qStart, 1) };
    case 'this_fy': return { from: at(fy, 3, 1), to: now };
    case 'last_fy': return { from: at(fy - 1, 3, 1), to: at(fy, 3, 1) };
  }
}

/** "FY 2026-27": how a financial year is written in India, named by the years it spans. */
export function fiscalYearLabel(ms: number, timeZone = DEFAULT_TIME_ZONE): string {
  const w = wallClock(ms, isTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE);
  const fy = w.m >= 3 ? w.y : w.y - 1;
  return `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;
}
export const DEFAULT_TIME_RANGE: TimePreset = '1h';

/** Auto-refresh choices. "off" means no timer. */
export const REFRESH_CHOICES = ['off', '10s', '30s', '1m', '5m'] as const;
export type RefreshChoice = (typeof REFRESH_CHOICES)[number];

/** The key the time range uses inside the filter values sent with each panel. Filter ids cannot start with "$". */
export const TIME_KEY = '$time';

export const isPresetRange = (v: string): boolean => (TIME_PRESETS as readonly string[]).includes(v) || (CALENDAR_PRESETS as readonly string[]).includes(v);

const UNIT_MS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
/** The widest window a dashboard may ask for. */
export const MAX_RANGE_MS = 400 * UNIT_MS['d'];

export function durationMs(text: string): number | null {
  const m = /^(\d{1,4})([smhd])$/.exec(text);
  return m ? Number(m[1]) * UNIT_MS[m[2]] : null;
}

/** The window in epoch milliseconds, or null when the value is not readable. */
export function resolveTimeRange(value: string | undefined | null, now = Date.now(), opts: TimeOptions = {}): { from: number; to: number } | null {
  const v = value || DEFAULT_TIME_RANGE;
  if ((TIME_PRESETS as readonly string[]).includes(v)) return { from: now - durationMs(v)!, to: now };
  if ((CALENDAR_PRESETS as readonly string[]).includes(v)) {
    const r = resolveCalendarPreset(v as CalendarPreset, now, opts);
    // The first instants of a new period: keep the window at least a minute wide.
    return { from: r.from, to: Math.max(r.to, r.from + 60_000) };
  }
  const m = /^(\d{10,14})\.\.(\d{10,14})$/.exec(v);
  if (!m) return null;
  const from = Number(m[1]), to = Number(m[2]);
  if (!(from < to) || to - from > MAX_RANGE_MS) return null;
  return { from, to };
}

export function refreshMs(choice: string | null | undefined): number | null {
  if (!choice || choice === 'off' || !(REFRESH_CHOICES as readonly string[]).includes(choice)) return null;
  return durationMs(choice);
}

/** Steps a chart may use, smallest first. Rounded so the points line up between refreshes. */
const NICE_STEPS = [15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400].map((s) => s * 1000);

/**
 * The step for a range query: about one point every few pixels of chart width, never under 15 seconds,
 * and never more than 11,000 points (the limit Prometheus-compatible servers set).
 */
export function autoStepMs(rangeMs: number, widthPx = 1000): number {
  const points = Math.max(30, Math.min(Math.floor(widthPx / 3), 1000));
  const raw = Math.max(rangeMs / points, rangeMs / 11_000);
  return NICE_STEPS.find((s) => s >= raw) ?? Math.ceil(raw / 86_400_000) * 86_400_000;
}

/** A rate window that always holds several samples at this step: four steps, at least one minute. Written as "5m". */
export function rateWindow(stepMs: number): string {
  const s = Math.max(60, Math.ceil((stepMs * 4) / 1000));
  return s % 3600 === 0 ? `${s / 3600}h` : s % 60 === 0 ? `${s / 60}m` : `${s}s`;
}
