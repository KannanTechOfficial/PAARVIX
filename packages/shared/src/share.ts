/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * Share links. A link opens a read-only copy of one dashboard without signing in. Its queries run
 * as the scope chosen when the link was made, and row rules for that scope still apply.
 * - creator: as the person who made the link, with their own row rules.
 * - role: as the chosen role. A role with row rules needs an attribute, which a link has none of, so such data is refused.
 */
export type ShareScope = 'creator' | 'role';

export interface ShareLinkView {
  id: string;
  dashboardId: string;
  label: string;
  scope: ShareScope;
  roleId: string | null;
  roleName: string | null;
  hasPassword: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  allowedDomains: string[];
  createdAt: string;
  lastUsedAt: string | null;
  creator: { id: string; name: string };
  /** The first characters of the token, so links can be told apart. The full token is shown only once. */
  tokenStart: string;
  /** Set when the link opens a snapshot (frozen data) rather than the live dashboard. */
  snapshotId: string | null;
  /** Only in the reply that creates the link. */
  token?: string;
}

export interface ShareLinkInput {
  label?: string;
  scope?: ShareScope;
  roleId?: string | null;
  password?: string;
  /** ISO time, or null for a link that does not expire. */
  expiresAt?: string | null;
  /** Sites allowed to show the dashboard in an iframe, e.g. "https://college.example.edu". Empty: no embedding. */
  allowedDomains?: string[];
}

export const MAX_SHARE_LINKS_PER_DASHBOARD = 20;
export const MAX_SHARE_EMBED_SITES = 10;
