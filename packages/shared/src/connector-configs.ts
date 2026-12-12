/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { z } from 'zod';

const text = (max: number) => z.string().trim().min(1).max(max);
const flag = z.preprocess((v) => v === true || v === 'true' || v === 1 || v === 'on', z.boolean());

/**
 * Microsoft SQL Server and Azure SQL. The password is stored encrypted by the server.
 * encrypt: TLS on the connection (on by default, required by Azure SQL).
 * trustServerCertificate: accept a certificate that cannot be verified, e.g. self-signed. Off by default.
 * instance: a named instance (e.g. SQLEXPRESS), found through SQL Server Browser. Leave the port empty with it.
 */
export const mssqlConfigSchema = z.object({
  host: text(255).regex(/^[^\s/\\]+$/, 'Host must be a name or address, without spaces or slashes'),
  port: z.preprocess((v) => (v === '' || v === null || v === undefined ? undefined : Number(v)), z.number().int().min(1).max(65535).optional()),
  instance: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().regex(/^[A-Za-z0-9_$#-]{1,64}$/, 'Instance name is not valid').optional()),
  database: text(128),
  user: text(128),
  password: z.string().max(1000).optional(),
  encrypt: flag.default(true),
  trustServerCertificate: flag.default(false),
});
export type MssqlConfig = z.infer<typeof mssqlConfigSchema>;

/** The built-in demo tables. Nothing to connect: rows are made up on the server, the same for the same seed. */
export const DEMO_TABLES = ['random_walk', 'sine_wave', 'server_metrics', 'service_status', 'logs', 'sales'] as const;
export type DemoTable = (typeof DEMO_TABLES)[number];

export const MAX_DEMO_SERIES = 10;

export const demoConfigSchema = z.object({
  /** Same seed, same numbers. Change it for a different but repeatable set. */
  seed: z.preprocess((v) => (v === '' || v === null || v === undefined ? 1 : Number(v)), z.number().int().min(0).max(2_147_483_647)),
  /** How many lines random_walk draws. */
  series: z.preprocess((v) => (v === '' || v === null || v === undefined ? 3 : Number(v)), z.number().int().min(1).max(MAX_DEMO_SERIES)),
});
export type DemoConfig = z.infer<typeof demoConfigSchema>;

/** The first problem in plain words, for a 400 answer. */
export function configProblem(error: z.ZodError): string {
  const first = error.issues[0];
  const field = first?.path.join('.') || 'config';
  return `${field}: ${first?.message ?? 'not valid'}`;
}
