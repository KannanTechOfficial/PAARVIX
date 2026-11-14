/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, ForbiddenException, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { type AuthUser, can } from '../access/auth-user';
import { FeaturesService } from '../access/features.service';
import { DEFAULT_SECURITY, type SecurityPolicy, securityPolicy } from '../auth/security-policy';
import { EMBED_DOMAIN, MAX_EMBED_DOMAINS } from '@paarvix/shared';

/** Theme layer 1: tokens only. No CSS, no scripts, no URLs. */
export interface ThemeTokens {
  primary: string;
  accent: string;
  warn: string;
  radius: number;
  density: 'comfortable' | 'compact';
}

export interface OrgSettings {
  name: string;
  defaultLanguage: 'en' | 'ta';
}

/** Sites a dashboard may show inside an embedded-page panel. Empty means none. */
export interface EmbedSettings {
  allowedDomains: string[];
}

export const DEFAULT_EMBEDS: EmbedSettings = { allowedDomains: [] };

export const DEFAULT_THEME: ThemeTokens = {
  primary: '#1E3A8A',
  accent: '#14B8A6',
  warn: '#F97316',
  radius: 8,
  density: 'comfortable',
};

export const DEFAULT_ORG: OrgSettings = { name: 'Paarvix', defaultLanguage: 'en' };

const HEX = /^#[0-9a-fA-F]{6}$/;

@Injectable()
export class SettingsService implements OnModuleInit {
  private readonly logger = new Logger(SettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly features: FeaturesService,
  ) {}

  /** Loads the sign-in rules into memory, where the permissions guard reads them. */
  async onModuleInit() {
    try {
      securityPolicy.set(await this.read('security', DEFAULT_SECURITY));
    } catch (e) {
      this.logger.warn(`Security settings not loaded yet: ${(e as Error).message}`);
    }
  }

  private async read<T>(key: string, fallback: T): Promise<T> {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    return row ? { ...fallback, ...(row.value as object) } : fallback;
  }

  private write(key: string, value: object) {
    return this.prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
  }

  /** Readable by every signed-in user, since the app needs the theme and name to draw itself. */
  async getAll() {
    return {
      org: await this.read('org', DEFAULT_ORG),
      theme: await this.read('theme', DEFAULT_THEME),
      security: await this.read('security', DEFAULT_SECURITY),
      embeds: await this.embeds(),
    };
  }

  /** The embed allow-list, also checked when a dashboard is saved. */
  async embeds(): Promise<EmbedSettings> {
    const e = await this.read('embeds', DEFAULT_EMBEDS);
    return { allowedDomains: Array.isArray(e.allowedDomains) ? e.allowedDomains.filter((d) => typeof d === 'string' && EMBED_DOMAIN.test(d)) : [] };
  }

  private cleanEmbeds(input: Partial<EmbedSettings>): EmbedSettings {
    if (!Array.isArray(input.allowedDomains)) throw new BadRequestException('allowedDomains must be a list');
    const out = new Set<string>();
    for (const raw of input.allowedDomains) {
      const d = String(raw).trim().toLowerCase();
      if (!d) continue;
      if (!EMBED_DOMAIN.test(d)) throw new BadRequestException(`Not a domain: ${d.slice(0, 80)}. Use a name like example.com or *.example.com`);
      out.add(d);
    }
    if (out.size > MAX_EMBED_DOMAINS) throw new BadRequestException(`At most ${MAX_EMBED_DOMAINS} domains`);
    return { allowedDomains: [...out] };
  }

  private cleanOrg(input: Partial<OrgSettings>, base: OrgSettings): OrgSettings {
    const out = { ...base };
    if (input.name !== undefined) {
      const name = String(input.name).trim();
      if (name.length < 2 || name.length > 80) throw new BadRequestException('Organisation name must be 2 to 80 characters');
      out.name = name;
    }
    if (input.defaultLanguage !== undefined) {
      if (input.defaultLanguage !== 'en' && input.defaultLanguage !== 'ta') throw new BadRequestException('Language must be en or ta');
      out.defaultLanguage = input.defaultLanguage;
    }
    return out;
  }

  private cleanTheme(input: Partial<ThemeTokens>, base: ThemeTokens): ThemeTokens {
    const out = { ...base };
    for (const key of ['primary', 'accent', 'warn'] as const) {
      if (input[key] !== undefined) {
        if (!HEX.test(String(input[key]))) throw new BadRequestException(`${key} must be a colour like #1E3A8A`);
        out[key] = String(input[key]).toUpperCase();
      }
    }
    if (input.radius !== undefined) {
      const r = Number(input.radius);
      if (!Number.isInteger(r) || r < 0 || r > 16) throw new BadRequestException('Corner radius must be 0 to 16');
      out.radius = r;
    }
    if (input.density !== undefined) {
      if (input.density !== 'comfortable' && input.density !== 'compact') throw new BadRequestException('Density must be comfortable or compact');
      out.density = input.density;
    }
    return out;
  }

  async update(body: { org?: Partial<OrgSettings>; theme?: Partial<ThemeTokens>; security?: Partial<SecurityPolicy>; embeds?: Partial<EmbedSettings> }, user: AuthUser) {
    const unknown = Object.keys(body ?? {}).filter((k) => k !== 'org' && k !== 'theme' && k !== 'security' && k !== 'embeds');
    if (unknown.length) throw new BadRequestException(`Unknown setting: ${unknown[0].slice(0, 40)}`);
    const current = await this.getAll();

    if (body.org) {
      if (!can(user, 'settings:write')) throw new ForbiddenException('You cannot change organisation settings');
      await this.write('org', this.cleanOrg(body.org, current.org));
    }
    if (body.embeds) {
      if (!can(user, 'settings:write')) throw new ForbiddenException('You cannot change which sites may be embedded');
      await this.write('embeds', this.cleanEmbeds(body.embeds));
    }
    if (body.theme) {
      if (!can(user, 'theme:write')) throw new ForbiddenException('You cannot change the theme');
      this.features.assertEnabled('theme.custom');
      await this.write('theme', this.cleanTheme(body.theme, current.theme));
    }
    if (body.security) {
      // Only a Super Admin sets sign-in rules, and only once their own account would pass them.
      if (!user.isSuperAdmin) throw new ForbiddenException('Only a Super Admin can change sign-in rules');
      const next: SecurityPolicy = { ...current.security };
      if (body.security.requireAdminTwoFactor !== undefined) {
        if (typeof body.security.requireAdminTwoFactor !== 'boolean') throw new BadRequestException('requireAdminTwoFactor must be true or false');
        if (body.security.requireAdminTwoFactor && !user.twoFactorEnabled) {
          throw new BadRequestException('Turn on two-step sign-in for your own account first, in My account.');
        }
        next.requireAdminTwoFactor = body.security.requireAdminTwoFactor;
      }
      await this.write('security', next);
      securityPolicy.set(next);
    }
    return this.getAll();
  }

  async resetTheme(user: AuthUser) {
    if (!can(user, 'theme:write')) throw new ForbiddenException('You cannot change the theme');
    await this.write('theme', DEFAULT_THEME);
    return this.getAll();
  }
}
