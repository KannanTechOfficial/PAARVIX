/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { AlertsService } from './alerts.service';

const TICK_MS = 30_000;

/**
 * Lite-mode scheduler: a timer in the API process, no Redis or queue. Each tick runs the rules that are due,
 * one at a time, and never overlaps the previous tick. Set PAARVIX_ALERTS_SCHEDULER=off to stop it on a server
 * that should not send alerts (for example a second API replica).
 */
@Injectable()
export class AlertsScheduler implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AlertsScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly alerts: AlertsService) {}

  onApplicationBootstrap() {
    if (process.env.PAARVIX_ALERTS_SCHEDULER === 'off') return this.logger.log('Alert scheduler is off');
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.alerts.runDue();
    } catch (e) {
      // The database may be restarting; the next tick tries again.
      this.logger.warn(`Alert check skipped: ${(e as Error)?.message?.slice(0, 120)}`);
    } finally {
      this.running = false;
    }
  }
}
