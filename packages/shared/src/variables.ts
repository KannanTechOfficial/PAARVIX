/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * Checks for the dashboard settings that came with the newer filter types, the time zone and links.
 * The server runs these when a dashboard is saved; the file import schema reuses them.
 */
import { z } from 'zod';
import { MAX_DASHBOARD_LINKS, MAX_PANEL_LINKS, isSafeLinkUrl } from './dashboard';
import { WEEK_STARTS, isTimeZone } from './time-range';

const title = z.string().trim().min(1, 'needs a title').max(60);
const safeUrl = z.string().max(2000).refine(isSafeLinkUrl, 'must be an https or http address, or a path in Paarvix starting with /');
const TAG = /^[a-z0-9][a-z0-9 _-]{0,49}$/;

export const panelLinkSchema = z.object({
  title,
  url: safeUrl,
  newTab: z.boolean().optional(),
});

export const dashboardLinkSchema = z
  .object({
    kind: z.enum(['dashboards', 'url']),
    title,
    tag: z.string().trim().toLowerCase().regex(TAG, 'must be a tag of lower-case letters, digits, spaces, _ or -').optional(),
    url: safeUrl.optional(),
    keepTime: z.boolean().optional(),
    keepFilters: z.boolean().optional(),
    newTab: z.boolean().optional(),
  })
  .refine((l) => (l.kind === 'url' ? !!l.url : !!l.tag), 'a link to dashboards needs a tag, and a link to an address needs the address');

export const dashboardLinksSchema = z.array(dashboardLinkSchema).max(MAX_DASHBOARD_LINKS);
export const panelLinksSchema = z.array(panelLinkSchema).max(MAX_PANEL_LINKS);

/** "browser", "UTC" or a zone this runtime knows. */
export const timeZoneSchema = z.string().max(64).refine((tz) => tz === 'browser' || isTimeZone(tz), 'is not a time zone');

export const timeSettingsSchema = z.object({
  timezone: timeZoneSchema.optional(),
  weekStart: z.enum(WEEK_STARTS as [string, ...string[]]).optional(),
});

/** Reads a zod result as one readable sentence. */
export function zodMessage(what: string, err: z.ZodError): string {
  const i = err.issues[0];
  return `${what}${i?.path.length ? ` (${i.path.join('.')})` : ''} ${i?.message ?? 'is not valid'}`;
}

/**
 * Built-in placeholders every query may use, beside the dashboard's own filters. Each becomes a bound
 * parameter in SQL, and an escaped value in PromQL.
 */
export const BUILTIN_PLACEHOLDERS = [
  'range.from', 'range.to', 'range.interval', 'range.interval_seconds', 'range.window',
  'dashboard.name', 'user.name', 'user.login',
] as const;
export type BuiltinPlaceholder = (typeof BUILTIN_PLACEHOLDERS)[number];

/** What the built-ins stand for when a panel runs. */
export interface BuiltinValues {
  dashboardName?: string;
  userName?: string;
  userLogin?: string;
}
