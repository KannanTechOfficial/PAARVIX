/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  type TeamMemberView, type TeamView, teamInputSchema, teamMemberInputSchema, teamMemberUpdateSchema, teamUpdateSchema,
} from '@paarvix/shared';
import { PrismaService } from '../prisma/prisma.service';
import { type AuthUser, can } from '../access/auth-user';
import { FeaturesService } from '../access/features.service';
import { parseBody } from '../access/validate';

/**
 * Teams: named groups of people that can be given access like roles.
 * People with teams:write manage every team. A team admin manages their own team's name, email and members.
 * Anyone signed in sees team names (so folder admins can grant access to a team); details go only to
 * people who may see them.
 */
@Injectable()
export class TeamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly features: FeaturesService,
  ) {}

  private isTeamAdmin(user: AuthUser, teamId: string) {
    return (user.teamAdminIds ?? []).includes(teamId);
  }

  /** May change this team's name, email and members. */
  canManage(user: AuthUser, teamId: string): boolean {
    if (user.locked) return false;
    return can(user, 'teams:write') || this.isTeamAdmin(user, teamId);
  }

  /** May see this team's members and email. */
  private canSee(user: AuthUser, teamId: string): boolean {
    return can(user, 'teams:read') || can(user, 'teams:write') || (user.teamIds ?? []).includes(teamId);
  }

  private toView(t: { id: string; name: string; email: string | null; _count: { members: number } }, user: AuthUser): TeamView {
    const member = (user.teamIds ?? []).includes(t.id);
    return {
      id: t.id,
      name: t.name,
      email: this.canSee(user, t.id) ? t.email : null,
      memberCount: t._count.members,
      membership: this.isTeamAdmin(user, t.id) ? 'admin' : member ? 'member' : null,
      canManage: this.canManage(user, t.id),
      canDelete: !user.locked && can(user, 'teams:write'),
    };
  }

  async list(user: AuthUser): Promise<TeamView[]> {
    this.features.assertEnabled('teams.permissions');
    const rows = await this.prisma.team.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { members: true } } } });
    return rows.map((t) => this.toView(t, user));
  }

  private async load(id: string) {
    const t = await this.prisma.team.findUnique({ where: { id }, include: { _count: { select: { members: true } } } });
    if (!t) throw new NotFoundException('Team not found');
    return t;
  }

  private mustManage(user: AuthUser, id: string) {
    if (!this.canManage(user, id)) throw new ForbiddenException('Only team admins and people who manage teams can change this team');
  }

  /** A team with its members, for people who may see it. */
  async get(id: string, user: AuthUser) {
    this.features.assertEnabled('teams.permissions');
    const t = await this.load(id);
    // "Not found" for teams the caller may not look into, so membership is not confirmed.
    if (!this.canSee(user, id)) throw new NotFoundException('Team not found');
    const members = await this.prisma.teamMember.findMany({
      where: { teamId: id },
      include: { user: { select: { id: true, name: true, email: true, isActive: true } } },
      orderBy: [{ isAdmin: 'desc' }, { createdAt: 'asc' }],
    });
    return {
      ...this.toView(t, user),
      members: members.map((m): TeamMemberView => ({
        userId: m.userId, name: m.user.name, email: m.user.email, isAdmin: m.isAdmin, isActive: m.user.isActive, addedAt: m.createdAt.toISOString(),
      })),
    };
  }

  private cleanEmail(email: string | null | undefined): string | null {
    return email ? email.trim().toLowerCase() : null;
  }

  private nameTaken(e: unknown): never {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('A team with that name already exists');
    throw e;
  }

  async create(body: unknown, user: AuthUser) {
    this.features.assertEnabled('teams.permissions');
    const input = parseBody(teamInputSchema, body);
    const t = await this.prisma.team
      .create({ data: { name: input.name, email: this.cleanEmail(input.email) }, include: { _count: { select: { members: true } } } })
      .catch((e) => this.nameTaken(e));
    return this.toView(t, user);
  }

  async update(id: string, body: unknown, user: AuthUser) {
    this.features.assertEnabled('teams.permissions');
    await this.load(id);
    this.mustManage(user, id);
    const input = parseBody(teamUpdateSchema, body);
    const data: Prisma.TeamUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.email !== undefined) data.email = this.cleanEmail(input.email);
    const t = await this.prisma.team
      .update({ where: { id }, data, include: { _count: { select: { members: true } } } })
      .catch((e) => this.nameTaken(e));
    return this.toView(t, user);
  }

  /** Deleting a team removes its members and every grant it had; the people themselves are not touched. */
  async remove(id: string) {
    this.features.assertEnabled('teams.permissions');
    await this.load(id);
    await this.prisma.team.delete({ where: { id } });
    return { removed: id };
  }

  async addMember(id: string, body: unknown, user: AuthUser) {
    this.features.assertEnabled('teams.permissions');
    await this.load(id);
    this.mustManage(user, id);
    const input = parseBody(teamMemberInputSchema, body);
    const person = await this.prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, isActive: true } });
    if (!person || !person.isActive) throw new NotFoundException('That person was not found or is inactive');
    await this.prisma.teamMember.upsert({
      where: { teamId_userId: { teamId: id, userId: input.userId } },
      create: { teamId: id, userId: input.userId, isAdmin: input.isAdmin ?? false },
      update: input.isAdmin === undefined ? {} : { isAdmin: input.isAdmin },
    });
    return this.get(id, user);
  }

  async updateMember(id: string, userId: string, body: unknown, user: AuthUser) {
    this.features.assertEnabled('teams.permissions');
    await this.load(id);
    this.mustManage(user, id);
    const input = parseBody(teamMemberUpdateSchema, body);
    const n = await this.prisma.teamMember.updateMany({ where: { teamId: id, userId }, data: { isAdmin: input.isAdmin } });
    if (n.count === 0) throw new NotFoundException('That person is not in this team');
    return this.get(id, user);
  }

  async removeMember(id: string, userId: string, user: AuthUser) {
    this.features.assertEnabled('teams.permissions');
    await this.load(id);
    this.mustManage(user, id);
    const n = await this.prisma.teamMember.deleteMany({ where: { teamId: id, userId } });
    if (n.count === 0) throw new NotFoundException('That person is not in this team');
    return this.get(id, user);
  }

  /**
   * People to pick from when adding team members or folder grants: active accounts matching the search,
   * at most 20. Only for people who can add someone somewhere: user and team managers, team admins,
   * dashboard managers, and admins of a folder.
   */
  async searchPeople(q: string | undefined, user: AuthUser) {
    if (!(await this.maySearchPeople(user))) throw new ForbiddenException('You cannot look up people');
    const text = (q ?? '').trim().slice(0, 100);
    const rows = await this.prisma.user.findMany({
      where: {
        isActive: true,
        ...(text ? { OR: [{ name: { contains: text, mode: 'insensitive' } }, { email: { contains: text, mode: 'insensitive' } }] } : {}),
      },
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
      take: 20,
    });
    return rows;
  }

  private async maySearchPeople(user: AuthUser): Promise<boolean> {
    if (user.locked) return false;
    if (can(user, 'users:read') || can(user, 'teams:write') || can(user, 'dashboards:write')) return true;
    if ((user.teamAdminIds ?? []).length) return true;
    const adminGrants = await this.prisma.folderPermission.count({
      where: { level: 'admin', OR: [{ userId: user.id }, { roleId: user.roleId }, { teamId: { in: user.teamIds ?? [] } }] },
    });
    return adminGrants > 0;
  }
}
