/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  type DashboardConfig, MAX_SHARE_EMBED_SITES, MAX_SHARE_LINKS_PER_DASHBOARD, SUPER_ADMIN, type ShareLinkInput, type ShareLinkView,
  upgradeDashboardConfig,
} from '@paarvix/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RolesService } from '../access/roles.service';
import { type AuthUser, can } from '../access/auth-user';
import { DashboardsService } from '../dashboards/dashboards.service';
import { requireSecret } from '../auth/require-secret';
import { snapshotDocument } from '../snapshots/snapshot-data';

type LinkRow = Prisma.ShareLinkGetPayload<{ include: { creator: { select: { id: true; name: true } }; role: { select: { name: true } } } }>;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const b64url = (b: Buffer) => b.toString('base64url');
/** How long a correct password keeps a link open in that browser. */
const UNLOCK_MS = 12 * 60 * 60 * 1000;
const MAX_KEYS = 10_000;

/** The snapshot a link opens, when it opens one. */
export interface SnapshotRef { id: string; expiresAt: Date | null }

/** Fixed-window counters in memory, which fits lite mode. Keyed on link plus address. */
class Throttle {
  private readonly hits = new Map<string, { n: number; until: number }>();
  constructor(private readonly max: number, private readonly windowMs: number) {}
  hit(key: string, message: string) {
    const now = Date.now();
    if (this.hits.size >= MAX_KEYS) {
      for (const [k, v] of this.hits) if (v.until < now) this.hits.delete(k);
      if (this.hits.size >= MAX_KEYS) this.hits.clear();
    }
    let b = this.hits.get(key);
    if (!b || b.until < now) {
      b = { n: 0, until: now + this.windowMs };
      this.hits.set(key, b);
    }
    if (++b.n > this.max) throw new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);
  }
}

/** An origin as a browser sends it: scheme, host and port, nothing else. */
export function cleanOrigin(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch {
    return null;
  }
}

/**
 * Share links: making and revoking them (for people who edit dashboards), and opening them (for anyone
 * holding the token). An open link is read-only and runs queries as its scope, with row rules applied.
 */
@Injectable()
export class ShareService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly roles: RolesService,
    private readonly dashboards: DashboardsService,
    private readonly config: ConfigService,
  ) {}

  /** Each viewer address may load at most this many panels a minute through one link. */
  private readonly requests = new Throttle(240, 60_000);
  /** Wrong passwords: a few tries, then a pause. */
  private readonly unlocks = new Throttle(10, 15 * 60_000);

  private view(l: LinkRow, token?: string): ShareLinkView {
    return {
      id: l.id,
      dashboardId: l.dashboardId,
      label: l.label,
      scope: l.scope === 'role' ? 'role' : 'creator',
      roleId: l.roleId,
      roleName: l.role?.name ?? null,
      hasPassword: !!l.passwordHash,
      expiresAt: l.expiresAt?.toISOString() ?? null,
      revokedAt: l.revokedAt?.toISOString() ?? null,
      allowedDomains: l.allowedDomains,
      createdAt: l.createdAt.toISOString(),
      lastUsedAt: l.lastUsedAt?.toISOString() ?? null,
      creator: l.creator,
      tokenStart: l.tokenStart,
      snapshotId: l.snapshotId ?? null,
      ...(token ? { token } : {}),
    };
  }

  private readonly include = { creator: { select: { id: true, name: true } }, role: { select: { name: true } } } as const;

  private async dashboardFor(id: string) {
    const d = await this.prisma.dashboard.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('Dashboard not found');
    if ((d.config as { template?: string } | null)?.template) throw new BadRequestException('Template screens cannot be shared by link');
    return d;
  }

  async list(dashboardId: string) {
    await this.dashboardFor(dashboardId);
    // Links to snapshots are listed with their snapshot, not with the live dashboard.
    const links = await this.prisma.shareLink.findMany({ where: { dashboardId, snapshotId: null }, include: this.include, orderBy: { createdAt: 'desc' } });
    return links.map((l) => this.view(l));
  }

  async listForSnapshot(dashboardId: string, snapshotId: string) {
    const links = await this.prisma.shareLink.findMany({ where: { dashboardId, snapshotId }, include: this.include, orderBy: { createdAt: 'desc' } });
    return links.map((l) => this.view(l));
  }

  /**
   * `snapshot` set: the link opens frozen data, so it runs as nobody (the scope is always the creator, who must still
   * manage dashboards) and cannot outlive the snapshot.
   */
  private async cleanInput(input: ShareLinkInput, user: AuthUser, snapshot?: SnapshotRef) {
    const scope = input?.scope === 'role' && !snapshot ? 'role' : 'creator';
    let roleId: string | null = null;
    if (scope === 'role') {
      const role = await this.prisma.role.findUnique({ where: { id: String(input.roleId ?? '') } });
      if (!role) throw new BadRequestException('Choose the role the link runs as');
      // A link must never see more than the person making it could grant.
      if (role.key === SUPER_ADMIN && !user.isSuperAdmin) throw new ForbiddenException('Only a Super Admin can share as Super Admin');
      roleId = role.id;
    }
    let expiresAt: Date | null = null;
    if (input?.expiresAt) {
      expiresAt = new Date(input.expiresAt);
      if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) throw new BadRequestException('Choose an expiry in the future');
    }
    if (snapshot?.expiresAt && (!expiresAt || expiresAt > snapshot.expiresAt)) expiresAt = snapshot.expiresAt;
    const raw = Array.isArray(input?.allowedDomains) ? input.allowedDomains : [];
    if (raw.length > MAX_SHARE_EMBED_SITES) throw new BadRequestException(`At most ${MAX_SHARE_EMBED_SITES} sites can embed one link`);
    const allowedDomains: string[] = [];
    for (const d of raw) {
      const o = cleanOrigin(String(d));
      if (!o) throw new BadRequestException(`"${String(d).slice(0, 80)}" is not a site address like https://example.org`);
      if (!allowedDomains.includes(o)) allowedDomains.push(o);
    }
    const password = typeof input?.password === 'string' ? input.password : '';
    if (password && (password.length < 6 || password.length > 200)) throw new BadRequestException('A link password needs 6 to 200 characters');
    return {
      label: String(input?.label ?? '').trim().slice(0, 80),
      scope,
      roleId,
      expiresAt,
      allowedDomains,
      passwordHash: password ? await argon2.hash(password, { type: argon2.argon2id }) : null,
    };
  }

  async create(dashboardId: string, input: ShareLinkInput, user: AuthUser, snapshot?: SnapshotRef) {
    await this.dashboardFor(dashboardId);
    if ((await this.prisma.shareLink.count({ where: { dashboardId, revokedAt: null } })) >= MAX_SHARE_LINKS_PER_DASHBOARD) {
      throw new BadRequestException(`A dashboard can have at most ${MAX_SHARE_LINKS_PER_DASHBOARD} active links. Revoke one first.`);
    }
    const data = await this.cleanInput(input, user, snapshot);
    const token = b64url(randomBytes(24));
    const link = await this.prisma.shareLink.create({
      data: { ...data, dashboardId, snapshotId: snapshot?.id ?? null, tokenHash: sha256(token), tokenStart: token.slice(0, 6), createdBy: user.id },
      include: this.include,
    });
    return this.view(link, token);
  }

  /** Changes label, expiry, sites or password. An empty password field keeps the current one; `removePassword` clears it. */
  async update(dashboardId: string, linkId: string, input: ShareLinkInput & { removePassword?: boolean }, user: AuthUser) {
    const link = await this.prisma.shareLink.findFirst({ where: { id: linkId, dashboardId }, include: { snapshot: { select: { id: true, expiresAt: true } } } });
    if (!link) throw new NotFoundException('Link not found');
    if (link.revokedAt) throw new BadRequestException('This link was revoked. Make a new one.');
    const data = await this.cleanInput({ scope: link.scope as 'creator' | 'role', roleId: link.roleId, ...input }, user, link.snapshot ?? undefined);
    const passwordChanged = !!data.passwordHash || !!input?.removePassword;
    const saved = await this.prisma.shareLink.update({
      where: { id: linkId },
      data: {
        label: data.label,
        scope: data.scope,
        roleId: data.roleId,
        expiresAt: data.expiresAt,
        allowedDomains: data.allowedDomains,
        ...(passwordChanged ? { passwordHash: input?.removePassword ? null : data.passwordHash, passwordVersion: { increment: 1 } } : {}),
      },
      include: this.include,
    });
    return this.view(saved);
  }

  /** `snapshotId` given: only a link to that snapshot is revoked. */
  async revoke(dashboardId: string, linkId: string, snapshotId?: string) {
    const n = await this.prisma.shareLink.updateMany({ where: { id: linkId, dashboardId, revokedAt: null, ...(snapshotId ? { snapshotId } : {}) }, data: { revokedAt: new Date() } });
    if (!n.count) throw new NotFoundException('Link not found');
    return { revoked: linkId };
  }

  // ---------- opening a link ----------

  private secret() {
    return requireSecret(this.config, 'JWT_SECRET');
  }

  private unlockKey(linkId: string, version: number, until: number) {
    const sig = createHmac('sha256', this.secret()).update(`share-unlock:${linkId}:${version}:${until}`).digest();
    return `${until}.${b64url(sig)}`;
  }

  private keyValid(link: { id: string; passwordVersion: number }, key: string | undefined) {
    if (!key) return false;
    const [untilText, sig] = key.split('.');
    const until = Number(untilText);
    if (!Number.isFinite(until) || until < Date.now() || !sig) return false;
    const want = Buffer.from(this.unlockKey(link.id, link.passwordVersion, until).split('.')[1]);
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got);
  }

  /**
   * Finds a usable link. Every failure answers the same "not found", so a guessed token learns nothing.
   * `parent` is the site showing the link in a frame; null when the link is opened directly.
   */
  private async open(token: string, ip: string, parent: string | null | undefined) {
    if (typeof token !== 'string' || !/^[\w-]{20,64}$/.test(token)) throw new NotFoundException('This link does not exist or has ended');
    this.requests.hit(`req:${sha256(token)}|${ip}`, 'Too many requests to this link. Wait a minute and try again.');
    const link = await this.prisma.shareLink.findUnique({ where: { tokenHash: sha256(token) }, include: { dashboard: true, snapshot: true } });
    const ended = (at: Date | null | undefined) => !!at && at.getTime() <= Date.now();
    if (!link || link.revokedAt || ended(link.expiresAt) || (link.snapshotId && (!link.snapshot || ended(link.snapshot.expiresAt)))) {
      throw new NotFoundException('This link does not exist or has ended');
    }
    if (parent !== null && parent !== undefined) {
      const origin = cleanOrigin(parent);
      // Framed by a site that is not on the list, or one that hid its address: refuse.
      if (!origin || !link.allowedDomains.includes(origin)) throw new ForbiddenException('This dashboard cannot be shown on this site');
    }
    return link;
  }

  /** The person or role the link's queries run as. A deactivated creator ends the link. */
  private async scopeUser(link: { createdBy: string; scope: string; roleId: string | null }): Promise<AuthUser> {
    const creator = await this.roles.resolve(link.createdBy);
    // The link lasts only while its maker may still manage dashboards.
    if (!creator || !can(creator, 'dashboards:write')) throw new NotFoundException('This link does not exist or has ended');
    if (link.scope !== 'role') return { ...creator, locked: false, sessionId: undefined };
    const role = link.roleId ? await this.prisma.role.findUnique({ where: { id: link.roleId } }) : null;
    if (!role) throw new NotFoundException('This link does not exist or has ended');
    // A role carries no personal attributes, so any row rule for it refuses the data rather than showing every row.
    return {
      id: creator.id,
      email: '',
      twoFactorEnabled: false,
      name: role.name,
      language: 'en',
      department: null,
      roleId: role.id,
      role: role.key,
      roleName: role.name,
      permissions: role.permissions,
      isSuperAdmin: role.key === SUPER_ADMIN,
      homeDashboardId: null,
      attributes: {},
      locked: false,
    };
  }

  private assertUnlocked(link: { id: string; passwordHash: string | null; passwordVersion: number }, key: string | undefined) {
    if (link.passwordHash && !this.keyValid(link, key)) throw new UnauthorizedException('This link needs its password');
  }

  /** What the share page needs to draw: title, layout and filters. No ids of people or roles. */
  async describe(token: string, ip: string, parent: string | null | undefined, key: string | undefined) {
    const link = await this.open(token, ip, parent);
    if (link.passwordHash && !this.keyValid(link, key)) return { needsPassword: true as const };
    await this.prisma.shareLink.update({ where: { id: link.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
    if (link.snapshot) {
      // Frozen data: nothing runs. The link's maker must still manage dashboards, as for a live link.
      await this.scopeUser(link);
      const doc = snapshotDocument(link.snapshot);
      return {
        needsPassword: false as const,
        title: doc.title,
        description: doc.description,
        config: doc.config,
        updatedAt: link.snapshot.createdAt,
        expiresAt: link.expiresAt,
        snapshot: { name: doc.name, createdAt: doc.createdAt, expiresAt: doc.expiresAt, filters: doc.filters, panels: doc.panels },
      };
    }
    const d = link.dashboard;
    return {
      needsPassword: false as const,
      title: d.title,
      description: d.description,
      config: upgradeDashboardConfig(d.config as unknown as DashboardConfig),
      updatedAt: d.updatedAt,
      expiresAt: link.expiresAt,
    };
  }

  async unlock(token: string, password: unknown, ip: string, parent: string | null | undefined) {
    const link = await this.open(token, ip, parent);
    if (!link.passwordHash) return { key: null };
    this.unlocks.hit(`unlock:${link.id}|${ip}`, 'Too many wrong passwords. Try again in 15 minutes.');
    const ok = typeof password === 'string' && password.length <= 200 && (await argon2.verify(link.passwordHash, password).catch(() => false));
    if (!ok) throw new UnauthorizedException('That password is not right');
    const until = Date.now() + UNLOCK_MS;
    return { key: this.unlockKey(link.id, link.passwordVersion, until), until };
  }

  async panelData(token: string, panelId: string, rawFilters: unknown, ip: string, parent: string | null | undefined, key: string | undefined) {
    const link = await this.open(token, ip, parent);
    this.assertUnlocked(link, key);
    if (link.snapshot) {
      await this.scopeUser(link);
      const frozen = snapshotDocument(link.snapshot).panels[String(panelId)];
      if (!frozen) throw new NotFoundException('Panel not found');
      if (frozen.warning === 'error') throw new BadRequestException(frozen.error ?? 'The panel could not be loaded');
      return frozen;
    }
    return this.dashboards.runPanel(link.dashboard.config, panelId, await this.scopeUser(link), rawFilters, link.dashboard.title);
  }

  async filterOptions(token: string, filterId: string, rawFilters: unknown, ip: string, parent: string | null | undefined, key: string | undefined) {
    const link = await this.open(token, ip, parent);
    this.assertUnlocked(link, key);
    if (link.snapshot) {
      // A snapshot's filters are fixed: the only choice is the value it was taken with.
      const values = (link.snapshot.filters ?? {}) as Record<string, string[]>;
      return { options: Array.isArray(values[filterId]) ? values[filterId] : [] };
    }
    return this.dashboards.runFilterOptions(link.dashboard.config, filterId, await this.scopeUser(link), rawFilters, link.dashboard.title);
  }
}
