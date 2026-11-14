/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { randomInt } from 'node:crypto';
import { generateSecret, generateURI, verify } from 'otplib';
import * as QRCode from 'qrcode';
import { SUPER_ADMIN } from '@paarvix/shared';
import { PrismaService } from '../prisma/prisma.service';
import { decryptSecret, encryptSecret } from '../datasources/secret.util';
import { requireSecret } from './require-secret';
import type { AuthUser } from '../access/auth-user';
import type { SessionMethod } from './sessions.service';

const RECOVERY_CODES = 10;
/** No 0/O or 1/I/L, so a code copied from paper is not misread. */
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** A code from the step before or after is accepted, for phones whose clock is a little off. */
const TOLERANCE_SECONDS = 30;
const CHALLENGE_TTL = '5m';

/** Wrong codes allowed per account before a pause, and how long the pause is. */
const MAX_WRONG = 5;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_KEYS = 10_000;

interface Challenge {
  sub: string;
  typ: 'mfa';
  method: SessionMethod;
}

/**
 * Two-step sign-in with an authenticator app (TOTP, RFC 6238), plus ten one-time recovery codes.
 *
 * - The secret is stored encrypted with PAARVIX_ENCRYPTION_KEY, like data source passwords.
 * - Recovery codes are stored as Argon2id hashes and each works once.
 * - A code accepted once cannot be used again (the last accepted time step is kept).
 * - Five wrong codes for one account pause code checks for that account for 15 minutes.
 */
@Injectable()
export class TwoFactorService {
  private readonly logger = new Logger(TwoFactorService.name);
  private readonly wrong = new Map<string, { failures: number[]; lockedUntil: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  private get issuer() {
    return 'Paarvix';
  }

  /** Challenge tokens use their own key, so they can never pass as access or refresh tokens. */
  private get challengeSecret() {
    return `${requireSecret(this.config, 'JWT_SECRET')}:two-step`;
  }

  // ---- Throttle ---------------------------------------------------------------------------

  private assertAllowed(userId: string) {
    const now = Date.now();
    const b = this.wrong.get(userId);
    if (b && b.lockedUntil > now) {
      const minutes = Math.ceil((b.lockedUntil - now) / 60_000);
      throw new HttpException(
        `Too many wrong codes. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private recordFailure(userId: string) {
    const now = Date.now();
    if (this.wrong.size >= MAX_KEYS) {
      for (const [k, v] of this.wrong) if (v.lockedUntil < now) this.wrong.delete(k);
      if (this.wrong.size >= MAX_KEYS) this.wrong.clear();
    }
    const b = this.wrong.get(userId) ?? { failures: [], lockedUntil: 0 };
    b.failures = b.failures.filter((t) => now - t < WINDOW_MS);
    b.failures.push(now);
    if (b.failures.length >= MAX_WRONG) {
      b.lockedUntil = now + WINDOW_MS;
      b.failures = [];
      this.logger.warn(`Two-step codes paused for user ${userId} after ${MAX_WRONG} wrong codes`);
    }
    this.wrong.set(userId, b);
  }

  // ---- Codes ------------------------------------------------------------------------------

  private static clean(code: unknown): string {
    return String(code ?? '').replace(/[\s-]/g, '').toUpperCase().slice(0, 32);
  }

  private newRecoveryCodes(): string[] {
    return Array.from({ length: RECOVERY_CODES }, () => {
      let s = '';
      for (let i = 0; i < 10; i++) s += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
      return `${s.slice(0, 5)}-${s.slice(5)}`;
    });
  }

  private async storeRecoveryCodes(userId: string): Promise<string[]> {
    const codes = this.newRecoveryCodes();
    const hashes = await Promise.all(codes.map((c) => argon2.hash(TwoFactorService.clean(c), { type: argon2.argon2id })));
    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.recoveryCode.createMany({ data: hashes.map((codeHash) => ({ userId, codeHash })) }),
    ]);
    return codes;
  }

  /** Checks an authenticator code against a secret, refusing a step already used. Returns the step on success. */
  private async checkTotp(secret: string, code: string, lastStep: number | null): Promise<number | null> {
    if (!/^\d{6}$/.test(code)) return null;
    const result = await verify({
      secret,
      token: code,
      epochTolerance: TOLERANCE_SECONDS,
      ...(lastStep !== null ? { afterTimeStep: lastStep } : {}),
    }).catch(() => ({ valid: false as const }));
    return result.valid && 'timeStep' in result ? result.timeStep : null;
  }

  /**
   * Checks a code for an account with two-step sign-in on: an authenticator code or an unused
   * recovery code (which is then spent). Counts wrong codes toward the pause.
   */
  async verifyCode(userId: string, rawCode: unknown): Promise<'app' | 'recovery'> {
    this.assertAllowed(userId);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.totpEnabled || !user.totpSecret) throw new UnauthorizedException('Two-step sign-in is not on for this account');
    const code = TwoFactorService.clean(rawCode);

    const step = await this.checkTotp(decryptSecret(user.totpSecret), code, user.totpLastStep);
    if (step !== null) {
      // Only moves forward, so two requests racing with the same code cannot both pass.
      const moved = await this.prisma.user.updateMany({
        where: { id: userId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
        data: { totpLastStep: step },
      });
      if (moved.count === 1) {
        this.wrong.delete(userId);
        return 'app';
      }
    } else if (code.length === 10) {
      const unused = await this.prisma.recoveryCode.findMany({ where: { userId, usedAt: null } });
      for (const rc of unused) {
        if (await argon2.verify(rc.codeHash, code).catch(() => false)) {
          const spent = await this.prisma.recoveryCode.updateMany({ where: { id: rc.id, usedAt: null }, data: { usedAt: new Date() } });
          if (spent.count === 1) {
            this.wrong.delete(userId);
            this.logger.log(`Recovery code used by user ${userId}`);
            return 'recovery';
          }
        }
      }
    }
    this.recordFailure(userId);
    throw new UnauthorizedException('That code is not right. Check the time on your phone, or use a recovery code.');
  }

  // ---- Sign-in challenge ------------------------------------------------------------------

  async isEnabled(userId: string): Promise<boolean> {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { totpEnabled: true } });
    return !!u?.totpEnabled;
  }

  /** A short-lived token that says "this person passed the first step". It cannot open any page by itself. */
  challenge(userId: string, method: SessionMethod): string {
    return this.jwt.sign({ sub: userId, typ: 'mfa', method } satisfies Challenge, { secret: this.challengeSecret, expiresIn: CHALLENGE_TTL });
  }

  readChallenge(token: unknown): Challenge {
    try {
      const p = this.jwt.verify<Challenge>(String(token ?? ''), { secret: this.challengeSecret });
      if (p.typ !== 'mfa' || !p.sub) throw new Error('wrong type');
      return p;
    } catch {
      throw new UnauthorizedException('Your sign-in took too long. Please sign in again.');
    }
  }

  // ---- Own account ------------------------------------------------------------------------

  async status(userId: string) {
    const [user, left] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { totpEnabled: true, totpEnabledAt: true } }),
      this.prisma.recoveryCode.count({ where: { userId, usedAt: null } }),
    ]);
    if (!user) throw new NotFoundException('User not found');
    return { enabled: user.totpEnabled, enabledAt: user.totpEnabledAt, recoveryCodesLeft: user.totpEnabled ? left : 0 };
  }

  /** Step 1: a new secret, shown as a QR code and as a key to type. Not active until confirmed. */
  async startEnrolment(user: AuthUser) {
    if (await this.isEnabled(user.id)) throw new ConflictException('Two-step sign-in is already on');
    const secret = generateSecret();
    await this.prisma.user.update({ where: { id: user.id }, data: { totpSecret: encryptSecret(secret), totpLastStep: null } });
    const uri = generateURI({ issuer: this.issuer, label: user.email, secret });
    const qr = await QRCode.toDataURL(uri, { errorCorrectionLevel: 'M', margin: 1, width: 220 });
    return { qr, secret: secret.replace(/(.{4})/g, '$1 ').trim(), uri };
  }

  /** Step 2: the first code from the app turns it on and returns the recovery codes, shown once. */
  async confirmEnrolment(user: AuthUser, rawCode: unknown) {
    this.assertAllowed(user.id);
    const row = await this.prisma.user.findUnique({ where: { id: user.id } });
    if (!row?.totpSecret) throw new BadRequestException('Start the setup again');
    if (row.totpEnabled) throw new ConflictException('Two-step sign-in is already on');
    const step = await this.checkTotp(decryptSecret(row.totpSecret), TwoFactorService.clean(rawCode), null);
    if (step === null) {
      this.recordFailure(user.id);
      throw new BadRequestException('That code is not right. Type the 6 digits your app shows now.');
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { totpEnabled: true, totpEnabledAt: new Date(), totpLastStep: step },
    });
    this.wrong.delete(user.id);
    this.logger.log(`Two-step sign-in turned on: ${user.email}`);
    return { recoveryCodes: await this.storeRecoveryCodes(user.id) };
  }

  /** Turning it off needs the password and a current code, so a borrowed unlocked laptop is not enough. */
  async disable(user: AuthUser, password: unknown, code: unknown) {
    const row = await this.prisma.user.findUnique({ where: { id: user.id } });
    if (!row?.totpEnabled) throw new BadRequestException('Two-step sign-in is not on');
    this.assertAllowed(user.id);
    const ok = await argon2.verify(row.passwordHash, String(password ?? '')).catch(() => false);
    if (!ok) {
      this.recordFailure(user.id);
      throw new ForbiddenException('Your password is not right');
    }
    await this.verifyCode(user.id, code);
    await this.clear(user.id);
    this.logger.log(`Two-step sign-in turned off: ${user.email}`);
    return { enabled: false };
  }

  /** New recovery codes replace all old ones. Needs a current code. */
  async regenerateRecoveryCodes(user: AuthUser, code: unknown) {
    await this.verifyCode(user.id, code);
    return { recoveryCodes: await this.storeRecoveryCodes(user.id) };
  }

  private async clear(userId: string) {
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { totpEnabled: false, totpSecret: null, totpEnabledAt: null, totpLastStep: null } }),
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
    ]);
    this.wrong.delete(userId);
  }

  // ---- Administrators ---------------------------------------------------------------------

  /** For someone who lost their phone and their recovery codes. They sign in with the password alone, then set it up again. */
  async adminReset(targetId: string, actor: AuthUser) {
    const target = await this.prisma.user.findUnique({ where: { id: targetId }, include: { assignedRole: true } });
    if (!target) throw new NotFoundException('User not found');
    if (target.assignedRole?.key === SUPER_ADMIN && !actor.isSuperAdmin) {
      throw new ForbiddenException('Only a Super Admin can manage Super Admins');
    }
    await this.clear(targetId);
    this.logger.log(`Two-step sign-in reset for ${target.email} by ${actor.email}`);
    return { reset: targetId };
  }
}
