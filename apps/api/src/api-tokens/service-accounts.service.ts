/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  SUPER_ADMIN,
  apiInputError,
  createServiceAccountSchema,
  updateServiceAccountSchema,
  type ServiceAccountInfo,
} from '@paarvix/shared';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../access/auth-user';
import { ApiTokensService } from './api-tokens.service';

/** Not a valid Argon2 hash, so no password can ever match it. Sign-in refuses service accounts anyway. */
const NO_PASSWORD = '!service-account';

const INCLUDE = {
  assignedRole: { select: { id: true, key: true, name: true, permissions: true } },
  _count: { select: { apiTokens: { where: { revokedAt: null } } } },
} as const;

type Row = {
  id: string; name: string; serviceDescription: string | null; isActive: boolean; department: string | null; attributes: unknown; createdAt: Date;
  assignedRole: { id: string; key: string; name: string; permissions: string[] } | null;
  _count: { apiTokens: number };
};

function view(u: Row): ServiceAccountInfo {
  return {
    id: u.id,
    name: u.name,
    description: u.serviceDescription,
    isActive: u.isActive,
    department: u.department,
    attributes: Object.fromEntries(Object.entries((u.attributes ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)])),
    role: u.assignedRole ? { id: u.assignedRole.id, key: u.assignedRole.key, name: u.assignedRole.name } : null,
    createdAt: u.createdAt.toISOString(),
    activeTokens: u._count.apiTokens,
  };
}

/**
 * Service accounts: non-human users for scripts, backups and other programs.
 * Stored as users (so roles, data-source access and row rules apply unchanged) that can never sign in.
 */
@Injectable()
export class ServiceAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: ApiTokensService,
  ) {}

  async list(): Promise<ServiceAccountInfo[]> {
    const rows = await this.prisma.user.findMany({ where: { isServiceAccount: true }, include: INCLUDE, orderBy: { createdAt: 'asc' } });
    return rows.map(view);
  }

  /** A service account, or 404. */
  async get(id: string): Promise<Row> {
    const u = await this.prisma.user.findFirst({ where: { id: String(id), isServiceAccount: true }, include: INCLUDE });
    if (!u) throw new NotFoundException('Service account not found');
    return u;
  }

  /**
   * Never a Super Admin, and nobody can give a service account a permission they lack:
   * otherwise a token for it would let them do more than they can themselves.
   */
  private async assignableRole(roleId: string, actor: AuthUser) {
    const role = await this.prisma.role.findUnique({ where: { id: roleId } });
    if (!role) throw new BadRequestException('Choose a role');
    if (role.key === SUPER_ADMIN) throw new ForbiddenException('A service account cannot be a Super Admin');
    this.assertCovers(actor, role.permissions);
    return role;
  }

  private assertCovers(actor: AuthUser, permissions: string[]) {
    if (actor.isSuperAdmin) return;
    const missing = permissions.find((p) => !actor.permissions.includes(p));
    if (missing) throw new ForbiddenException(`This service account's role has ${missing}, which you do not have`);
  }

  /** Before managing an existing account's tokens: the actor must hold everything its role allows. */
  async assertManageable(id: string, actor: AuthUser) {
    const u = await this.get(id);
    this.assertCovers(actor, u.assignedRole?.permissions ?? []);
    return u;
  }

  async create(raw: unknown, actor: AuthUser) {
    const parsed = createServiceAccountSchema.safeParse(raw ?? {});
    if (!parsed.success) throw new BadRequestException(apiInputError(parsed.error));
    const d = parsed.data;
    const role = await this.assignableRole(d.roleId, actor);
    const created = await this.prisma.user.create({
      data: {
        // A unique address that can never receive mail (.invalid is reserved), because email is required and unique.
        email: `sa-${randomBytes(6).toString('hex')}@service-account.invalid`,
        name: d.name,
        passwordHash: NO_PASSWORD,
        isServiceAccount: true,
        serviceDescription: d.description || null,
        roleId: role.id,
        department: d.department || null,
        attributes: d.attributes ?? {},
      },
    });
    return view(await this.get(created.id));
  }

  async update(id: string, raw: unknown, actor: AuthUser) {
    const current = await this.assertManageable(id, actor);
    const parsed = updateServiceAccountSchema.safeParse(raw ?? {});
    if (!parsed.success) throw new BadRequestException(apiInputError(parsed.error));
    const d = parsed.data;
    const data: Record<string, unknown> = {};
    if (d.name !== undefined) data['name'] = d.name;
    if (d.description !== undefined) data['serviceDescription'] = d.description || null;
    if (d.department !== undefined) data['department'] = d.department || null;
    if (d.attributes !== undefined) data['attributes'] = d.attributes;
    if (d.isActive !== undefined) data['isActive'] = d.isActive;
    if (d.roleId !== undefined && d.roleId !== current.assignedRole?.id) data['roleId'] = (await this.assignableRole(d.roleId, actor)).id;
    await this.prisma.user.update({ where: { id: current.id }, data });
    return view(await this.get(current.id));
  }

  /**
   * Removes the account and its tokens. Refused when it made dashboards, queries or other things that
   * must keep an owner; disable it instead.
   */
  async remove(id: string, actor: AuthUser) {
    const u = await this.assertManageable(id, actor);
    await this.tokens.revokeAll(u.id);
    try {
      await this.prisma.user.delete({ where: { id: u.id } });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2003') {
        throw new ConflictException('This service account made dashboards, queries or other items, so it cannot be removed. Disable it instead.');
      }
      throw e;
    }
    return { removed: u.id };
  }
}
