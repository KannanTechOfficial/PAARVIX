/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Injectable, inject, signal } from '@angular/core';
import { AdminApiService } from './admin-api.service';

/**
 * The sites an admin allows inside embedded-page panels. The server checks the list when a dashboard
 * is saved; the viewer checks it again before drawing, so removing a site takes effect at once.
 */
@Injectable({ providedIn: 'root' })
export class EmbedsService {
  private readonly api = inject(AdminApiService);
  readonly domains = signal<string[]>([]);
  readonly loaded = signal(false);
  private started = false;

  ensure() {
    if (this.started) return;
    this.started = true;
    this.api.settings().subscribe({
      next: (s) => {
        this.domains.set(s.embeds?.allowedDomains ?? []);
        this.loaded.set(true);
      },
      error: () => this.loaded.set(true),
    });
  }

  set(domains: string[]) {
    this.domains.set(domains);
    this.loaded.set(true);
    this.started = true;
  }
}
