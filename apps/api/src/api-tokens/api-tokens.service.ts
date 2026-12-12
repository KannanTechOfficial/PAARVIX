/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import {
  MAX_TOKENS_PER_OWNER,
  apiInputError,
  createApiTokenSchema,
  type ApiTokenInfo,
  type CreatedApiToken,
} from '@paarvix/shared';
import { PrismaService } from '../prisma/prisma.service';
import { RolesService } from '../access/roles.service';
import type { AuthUser } from '../access/auth-user';
import { generateToken, hashToken, isWellFormedToken, shownPart } from './token-format';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Last-used time is written at most this often per token, so busy scripts do not write on every request. */
const TOUCH_EVERY_MS = 60 * 1000;

const LIST_FIELDS = {
  id: true, name: true, prefix: true, readOnly: true, expiresAt: true, lastUsedAt: true, lastUsedIp: true, createdAt: true, revokedAt: true,
} as const;

type TokenRow = { id: string; name: string; prefix: string; readOnly: boolean; expiresAt: Date | null; lastUsedAt: Date | null; lastUsedIp: string | null; createdAt: Date; revokedAt: Date | null };

function info(t: TokenRow): ApiTokenInfo {
  return {
    id: t.id,
    name: t.name,
    prefix: t.prefix,
    readOnly: t.readOnly,
    expiresAt: t.expiresAt?.toISOString() ?? null,
    lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
    lastUsedIp: t.lastUsedIp,
    createdAt: t.createdAt.toISOString(),
    revokedAt: t.revokedAt?.toISOString() ?? null,
  };
}

/** Wrong tokens allowed from one address per minute before it is paused. */
const MAX_FAILURES_PER_MINUTE = 20;

/** One message for every refused token, so a caller cannot tell a revoked token from one that never existed. */
const REFUSED = 'This API token is not valid. It may have expired or been revoked.';

@Injectable()
export class ApiTokensService {
  private readonly logger = new Logger(ApiTokensService.name);
  /** Wrong-token counts per address for the current minute. Lite mode runs one API process. */
  private failures = new Map<string, number>();
  private failureWindow = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly roles: RolesService,
  ) {}

  /** Tokens of one owner, newest first. Revoked tokens are listed for 30 days so people can see what happened. */
  async list(ownerId: string): Promise<ApiTokenInfo[]> {
    const rows = await this.prisma.apiToken.findMany({
      where: { userId: ownerId, OR: [{ revokedAt: null }, { revokedAt: { gt: new Date(Date.now() - 30 * DAY_MS) } }] },
      select: LIST_FIELDS,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(info);
  }

  /** Makes a token for ownerId. The token is returned only here; afterwards only its hash exists. */
  async create(ownerId: string, raw: unknown, actor: AuthUser): Promise<CreatedApiToken> {
    const parsed = createApiTokenSchema.safeParse(raw ?? {});
    if (!parsed.success) throw new BadRequestException(apiInputError(parsed.error));
    const { name, expiresInDays, readOnly } = parsed.data;
    const active = await this.prisma.apiToken.count({ where: { userId: ownerId, revokedAt: null } });
    if (active >= MAX_TOKENS_PER_OWNER) throw new ConflictException(`At most ${MAX_TOKENS_PER_OWNER} tokens at once. Revoke one you no longer use.`);

    const token = generateToken();
    const row = await this.prisma.apiToken.create({
      data: {
        userId: ownerId,
        name,
        tokenHash: hashToken(token),
        prefix: shownPart(token),
        readOnly: !!readOnly,
        expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * DAY_MS) : null,
        createdById: actor.id,
      },
      select: LIST_FIELDS,
    });
    this.logger.log(`API token "${name}" (${row.prefix}…) made for user ${ownerId} by ${actor.email}`);
    return { ...info(row), token };
  }

  /** Stops a token at once. Revoking twice is fine. */
  async revoke(ownerId: string, tokenId: string) {
    const t = await this.prisma.apiToken.findUnique({ where: { id: String(tokenId) } });
    if (!t || t.userId !== ownerId) throw new NotFoundException('Token not found');
    if (!t.revokedAt) await this.prisma.apiToken.update({ where: { id: t.id }, data: { revokedAt: new Date() } });
    return { revoked: t.id };
  }

  async revokeAll(ownerId: string) {
    const r = await this.prisma.apiToken.updateMany({ where: { userId: ownerId, revokedAt: null }, data: { revokedAt: new Date() } });
    return r.count;
  }

  /**
   * The user a token acts as, read fresh from the database with the owner's current role,
   * so a token can never do more than its owner can now. Refused when the token is unknown,
   * revoked or expired, or the owner is deactivated.
   */
  async authenticate(raw: string, ip?: string): Promise<AuthUser> {
    const now = Date.now();
    const address = ip ?? 'unknown';
    this.assertNotPaused(address, now);
    const refuse = () => {
      this.failures.set(address, (this.failures.get(address) ?? 0) + 1);
      return new UnauthorizedException(REFUSED);
    };
    if (!isWellFormedToken(raw)) throw refuse();
    const t = await this.prisma.apiToken.findUnique({ where: { tokenHash: hashToken(raw) } });
    if (!t || t.revokedAt || (t.expiresAt && t.expiresAt.getTime() <= now)) throw refuse();
    const user = await this.roles.resolve(t.userId);
    if (!user) throw refuse();

    if (!t.lastUsedAt || now - t.lastUsedAt.getTime() > TOUCH_EVERY_MS) {
      this.prisma.apiToken
        .update({ where: { id: t.id }, data: { lastUsedAt: new Date(now), lastUsedIp: ip?.slice(0, 64) ?? null } })
        .catch(() => undefined);
    }
    return { ...user, sessionId: undefined, apiToken: { id: t.id, readOnly: t.readOnly } };
  }

  private assertNotPaused(address: string, now: number) {
    const window = Math.floor(now / 60_000);
    if (window !== this.failureWindow) {
      this.failureWindow = window;
      this.failures = new Map();
    }
    if ((this.failures.get(address) ?? 0) >= MAX_FAILURES_PER_MINUTE) {
      throw new HttpException('Too many wrong API tokens from this address. Wait a minute.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
