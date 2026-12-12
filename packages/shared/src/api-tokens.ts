/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * Service accounts and API tokens, for scripts and other programs that call the Paarvix API.
 * See docs/guide/api-and-tokens.md.
 *
 * A token looks like `pvx_` + 40 random letters and digits + 6 check characters. The fixed prefix lets
 * secret scanners spot a leaked token; the check characters let the server refuse a mistyped one
 * without a database lookup. Only the token's SHA-256 is stored, and it is shown once, when made.
 */
import { z } from 'zod';

export const API_TOKEN_PREFIX = 'pvx_';
/** Random part length, in base-62 characters (about 238 bits). */
export const API_TOKEN_RANDOM_LENGTH = 40;
export const API_TOKEN_CHECK_LENGTH = 6;
/** The whole token: prefix, random part, check characters. */
export const API_TOKEN_PATTERN = /^pvx_[A-Za-z0-9]{46}$/;
/** Characters of the token kept in plain text so people can tell their tokens apart. */
export const API_TOKEN_SHOWN_CHARS = 10;
/** Longest lifetime a token can be given. A token may also never expire. */
export const API_TOKEN_MAX_DAYS = 365 * 2;
/** Expiry choices offered on screen, in days; 0 means never. */
export const API_TOKEN_EXPIRY_CHOICES = [7, 30, 90, 365, 0] as const;
export const MAX_TOKENS_PER_OWNER = 50;

const name = z.string().trim().min(2, 'The name must be 2 to 60 characters').max(60, 'The name must be 2 to 60 characters');

export const createApiTokenSchema = z.object({
  name,
  /** Days until the token stops working; 0 or absent means it never expires. */
  expiresInDays: z.int().min(0).max(API_TOKEN_MAX_DAYS).optional(),
  /** A read-only token can fetch dashboards and run reads, but cannot change anything. */
  readOnly: z.boolean().optional(),
});
export type CreateApiTokenInput = z.infer<typeof createApiTokenSchema>;

const attributes = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Attribute names use lower-case letters, digits and _'), z.string().max(200))
  .refine((a) => Object.keys(a).length <= 20, 'At most 20 attributes')
  .refine((a) => !('email' in a) && !('department' in a), 'email and department cannot be set as attributes');

export const createServiceAccountSchema = z.object({
  name,
  description: z.string().trim().max(200).optional(),
  roleId: z.string().min(1, 'Choose a role').max(64),
  department: z.string().trim().max(80).nullable().optional(),
  attributes: attributes.optional(),
});
export type CreateServiceAccountInput = z.infer<typeof createServiceAccountSchema>;

export const updateServiceAccountSchema = createServiceAccountSchema.partial().extend({
  isActive: z.boolean().optional(),
});
export type UpdateServiceAccountInput = z.infer<typeof updateServiceAccountSchema>;

/** A token as listed: never the token itself. */
export interface ApiTokenInfo {
  id: string;
  name: string;
  prefix: string;
  readOnly: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  createdAt: string;
  revokedAt: string | null;
}

/** Returned once, when a token is made. `token` is never shown again. */
export interface CreatedApiToken extends ApiTokenInfo {
  token: string;
}

export interface ServiceAccountInfo {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  department: string | null;
  attributes: Record<string, string>;
  role: { id: string; key: string; name: string } | null;
  createdAt: string;
  activeTokens: number;
}

/** First message of a zod error, for a plain 400 response. */
export function apiInputError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'The request is not valid';
  const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
  return `${where}${issue.message}`;
}
