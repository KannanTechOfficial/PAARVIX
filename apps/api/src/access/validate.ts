/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';

/** The part of a zod schema used here, so the API needs no direct zod dependency. */
interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
}

/** Checks a request body against a shared zod schema; the first problem becomes a 400 with a plain message. */
export function parseBody<T>(schema: Schema<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const where = issue?.path?.length ? `${issue.path.map(String).join('.')}: ` : '';
  throw new BadRequestException(`${where}${issue?.message ?? 'Invalid input'}`);
}
