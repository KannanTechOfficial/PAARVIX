/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';
import { decryptSecret, encryptSecret } from '../datasources/secret.util';

const KEY = 'smtp';
export const EMAIL = /^[^\s@<>,;"]{1,64}@[^\s@<>,;"]{1,255}\.[^\s@<>,;"]{2,63}$/;

/** What is stored. The password only ever as ciphertext. */
interface StoredSmtp {
  host: string;
  port: number;
  /** true: TLS from the start (port 465). false: STARTTLS when the server offers it (587). */
  secure: boolean;
  user: string;
  from: string;
  encryptedPassword?: string;
}

/** What the browser sees: never the password, only whether one is set. */
export interface PublicSmtp {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  from: string;
  hasPassword: boolean;
  /** "settings" when saved in Paarvix, "env" when read from SMTP_* variables, "none" when not set up. */
  source: 'settings' | 'env' | 'none';
}

export interface Mail {
  to: string[];
  subject: string;
  text: string;
  html: string;
}

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Saved settings win; the SMTP_* variables of .env are the fallback so existing installs keep working. */
  private async stored(): Promise<{ cfg: StoredSmtp & { password?: string }; source: PublicSmtp['source'] }> {
    const row = await this.prisma.setting.findUnique({ where: { key: KEY } });
    if (row) {
      const v = row.value as unknown as StoredSmtp;
      return { cfg: { ...v, password: v.encryptedPassword ? decryptSecret(v.encryptedPassword) : undefined }, source: 'settings' };
    }
    const env = process.env;
    if (env.SMTP_HOST) {
      return {
        cfg: {
          host: env.SMTP_HOST,
          port: Number(env.SMTP_PORT) || 587,
          secure: Number(env.SMTP_PORT) === 465,
          user: env.SMTP_USER ?? '',
          from: env.SMTP_FROM ?? '',
          password: env.SMTP_PASS || undefined,
        },
        source: 'env',
      };
    }
    return { cfg: { host: '', port: 587, secure: false, user: '', from: '' }, source: 'none' };
  }

  async get(): Promise<PublicSmtp> {
    const { cfg, source } = await this.stored();
    return { host: cfg.host, port: cfg.port, secure: cfg.secure, user: cfg.user, from: cfg.from, hasPassword: !!cfg.password, source };
  }

  /** An empty password keeps the saved one; `clearPassword` removes it. */
  async save(input: Partial<PublicSmtp> & { password?: string; clearPassword?: boolean }): Promise<PublicSmtp> {
    const host = String(input.host ?? '').trim();
    if (!/^[A-Za-z0-9.-]{1,253}$/.test(host)) throw new BadRequestException('Enter the mail server host, for example smtp.gmail.com');
    const port = Number(input.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new BadRequestException('Port must be a number from 1 to 65535');
    const user = String(input.user ?? '').trim().slice(0, 200);
    const from = String(input.from ?? '').trim();
    if (!EMAIL.test(from.replace(/^.*<([^>]+)>\s*$/, '$1'))) throw new BadRequestException('Enter the address alerts are sent from');
    if (/[\r\n]/.test(from + user)) throw new BadRequestException('Line breaks are not allowed');

    const row = await this.prisma.setting.findUnique({ where: { key: KEY } });
    const old = (row?.value ?? {}) as unknown as StoredSmtp;
    const password = typeof input.password === 'string' ? input.password : '';
    const value: StoredSmtp = { host, port, secure: !!input.secure, user, from };
    if (password) value.encryptedPassword = encryptSecret(password);
    else if (!input.clearPassword && old.encryptedPassword) value.encryptedPassword = old.encryptedPassword;
    await this.prisma.setting.upsert({ where: { key: KEY }, update: { value: value as object }, create: { key: KEY, value: value as object } });
    return this.get();
  }

  async send(mail: Mail): Promise<void> {
    const { cfg, source } = await this.stored();
    if (source === 'none') throw new BadRequestException('Email is not set up. A Super Admin can set it up in Settings.');
    const transport = createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      requireTLS: !cfg.secure && cfg.port === 587,
      auth: cfg.user ? { user: cfg.user, pass: cfg.password ?? '' } : undefined,
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
    try {
      await transport.sendMail({ from: cfg.from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html });
    } catch (e) {
      const err = e as { code?: string; responseCode?: number; message?: string };
      // The server's reply can echo the user name, never the password; only the code and a short reason are kept.
      this.logger.warn(`Email failed: ${err.code ?? ''} ${err.responseCode ?? ''}`);
      if (err.code === 'EAUTH') throw new BadRequestException('The mail server refused the user name or password');
      if (err.code === 'ECONNECTION' || err.code === 'ETIMEDOUT' || err.code === 'ESOCKET' || err.code === 'EDNS') {
        throw new BadRequestException('Could not reach the mail server. Check the host, port and TLS setting.');
      }
      throw new BadRequestException(`The mail server did not accept the message${err.responseCode ? ` (${err.responseCode})` : ''}`);
    } finally {
      transport.close();
    }
  }
}

/** Escapes text for the HTML part of an email. */
export function html(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
