/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router, RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { AuthService } from '../../core/services/auth.service';
import { errorText } from '../../core/services/admin-api.service';
import { IconComponent } from '../../core/ui/icon.component';

/**
 * First run, straight after the admin account is made: three ways to a first dashboard.
 * The sample is one click and opens a finished dashboard; the other two start the data source form.
 */
@Component({
  selector: 'pvx-welcome',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslatePipe, IconComponent],
  template: `
    <div class="pvx-page welcome">
      <header>
        <h1>{{ 'welcome.title' | translate }}</h1>
        <p>{{ 'welcome.subtitle' | translate }}</p>
      </header>
      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }
      <div class="choices">
        @if (canSample()) {
          <button type="button" class="choice primary" (click)="sample()" [disabled]="busy()">
            <pvx-icon name="dashboards" [size]="28" />
            <strong>{{ 'welcome.sample' | translate }}</strong>
            <span>{{ busy() ? ('welcome.sampleBusy' | translate) : ('welcome.sampleHint' | translate) }}</span>
          </button>
        }
        <a class="choice" routerLink="/datasources" [queryParams]="{ add: 'excel' }">
          <pvx-icon name="table" [size]="28" />
          <strong>{{ 'welcome.upload' | translate }}</strong>
          <span>{{ 'welcome.uploadHint' | translate }}</span>
        </a>
        <a class="choice" routerLink="/datasources" [queryParams]="{ add: 'postgres' }">
          <pvx-icon name="datasources" [size]="28" />
          <strong>{{ 'welcome.database' | translate }}</strong>
          <span>{{ 'welcome.databaseHint' | translate }}</span>
        </a>
      </div>
      <p class="skip"><a routerLink="/dashboards">{{ 'welcome.skip' | translate }}</a></p>
    </div>
  `,
  styles: [`
    .welcome { max-width: 960px; margin: 0 auto; }
    header h1 { font-family: var(--pvx-font-brand); margin: 0; font-size: clamp(24px, 4vw, 34px); }
    header p { color: var(--pvx-text-muted); margin: 8px 0 24px; }
    .choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; }
    .choice { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 24px; min-height: 160px; text-align: left;
      background: var(--pvx-bg-card); border: 1px solid var(--pvx-border); border-radius: var(--pvx-radius-lg); color: var(--pvx-text);
      font: inherit; cursor: pointer; text-decoration: none; transition: border-color 0.15s var(--pvx-ease), box-shadow 0.15s var(--pvx-ease); }
    .choice:hover, .choice:focus-visible { border-color: var(--pvx-primary); box-shadow: var(--pvx-shadow-md); }
    .choice.primary { border-color: var(--pvx-primary); }
    .choice strong { font-size: 18px; }
    .choice span { color: var(--pvx-text-muted); font-size: 14px; }
    .choice:disabled { opacity: 0.7; cursor: progress; }
    .skip { margin-top: 24px; font-size: 14px; }
  `],
})
export class WelcomeComponent {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);

  readonly busy = signal(false);
  readonly error = signal('');
  readonly canSample = computed(() => this.auth.can('datasources:write') && this.auth.can('queries:write') && this.auth.can('dashboards:write'));

  sample() {
    this.busy.set(true);
    this.error.set('');
    this.http.post<{ dashboardId: string }>('/api/onboarding/sample', {}).subscribe({
      next: (r) => this.router.navigate(['/d', r.dashboardId]),
      error: (e) => {
        this.busy.set(false);
        this.error.set(errorText(e));
      },
    });
  }
}
