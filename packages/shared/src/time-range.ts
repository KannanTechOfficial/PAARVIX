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
export const DEFAULT_TIME_RANGE: TimePreset = '1h';

/** Auto-refresh choices. "off" means no timer. */
export const REFRESH_CHOICES = ['off', '10s', '30s', '1m', '5m'] as const;
export type RefreshChoice = (typeof REFRESH_CHOICES)[number];

/** The key the time range uses inside the filter values sent with each panel. Filter ids cannot start with "$". */
export const TIME_KEY = '$time';

const UNIT_MS: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
/** The widest window a dashboard may ask for. */
export const MAX_RANGE_MS = 400 * UNIT_MS['d'];

export function durationMs(text: string): number | null {
  const m = /^(\d{1,4})([smhd])$/.exec(text);
  return m ? Number(m[1]) * UNIT_MS[m[2]] : null;
}

/** The window in epoch milliseconds, or null when the value is not readable. */
export function resolveTimeRange(value: string | undefined | null, now = Date.now()): { from: number; to: number } | null {
  const v = value || DEFAULT_TIME_RANGE;
  if ((TIME_PRESETS as readonly string[]).includes(v)) return { from: now - durationMs(v)!, to: now };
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
