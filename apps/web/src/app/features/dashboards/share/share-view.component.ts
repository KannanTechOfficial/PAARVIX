/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { type DashboardFilter, type FilterValues, effectiveFilterValues, filterValuesFromParams, upgradeDashboardConfig } from '@paarvix/shared';
import { errorText } from '../../../core/services/admin-api.service';
import { ShareApiService, type ShareAccess, type SharedDashboard, framingParent } from '../../../core/services/share-api.service';
import { ThemeService } from '../../../core/services/theme.service';
import { IconComponent } from '../../../core/ui/icon.component';
import { FilterBarComponent, type OptionsLoader } from '../filters/filter-bar.component';
import { filterParams } from '../filters/filter-text';
import { DashboardCanvasComponent } from '../viewer/dashboard-canvas.component';

/** Filter values a snapshot was taken with, as short "Label: a, b" lines. The time range is shown as given. */
export function snapshotFilterText(filters: DashboardFilter[], values: FilterValues): string[] {
  const out: string[] = [];
  const time = values['$time']?.[0];
  if (time) out.push(time);
  for (const f of filters) {
    const v = values[f.id];
    if (v?.length) out.push(`${f.label || f.id}: ${v.join(', ')}`);
  }
  return out;
}

const keyStore = (token: string) => `paarvix-share-key:${token.slice(0, 12)}`;

/** A dashboard opened through a share link: read-only, no sign-in, no menu. */
@Component({
  selector: 'pvx-share-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, DatePipe, TranslatePipe, IconComponent, FilterBarComponent, DashboardCanvasComponent],
  template: `
    <div class="page" [class.framed]="framed">
      @if (error()) {
        <div class="centre"><p class="pvx-note error" role="alert">{{ error() }}</p></div>
      } @else if (needsPassword()) {
        <form class="centre card" (ngSubmit)="unlock()">
          <pvx-icon name="lock" [size]="28" />
          <h1>{{ 'share.locked' | translate }}</h1>
          <p>{{ 'share.lockedHint' | translate }}</p>
          <label class="pvx-sr-only" for="share-pw">{{ 'share.password' | translate }}</label>
          <input id="share-pw" class="pvx-input" type="password" name="password" [(ngModel)]="password" autocomplete="current-password" required />
          @if (unlockError()) { <p class="pvx-note error" role="alert">{{ unlockError() }}</p> }
          <button type="submit" class="pvx-btn primary" [disabled]="busy() || !password">{{ 'share.open' | translate }}</button>
        </form>
      } @else if (dash(); as d) {
        <header class="head">
          <div>
            <span class="org">{{ theme.orgName() }}</span>
            <h1>{{ d.title }}</h1>
            @if (d.description) { <p>{{ d.description }}</p> }
          </div>
          @if (!d.snapshot) {
            <button type="button" class="pvx-btn icon-only" (click)="refresh()" [attr.aria-label]="'dashboards.refresh' | translate"><pvx-icon name="refresh" [size]="18" /></button>
          }
        </header>
        @if (d.snapshot; as snap) {
          <p class="pvx-note snap" role="note">
            <pvx-icon name="lock" [size]="16" />
            <span>{{ 'snapshots.frozenAt' | translate: { date: (snap.createdAt | date: 'dd-MM-yyyy HH:mm') } }}
              @if (snap.name) { · {{ snap.name }} }
              @if (snap.expiresAt) { · {{ 'snapshots.endsOn' | translate: { date: (snap.expiresAt | date: 'dd-MM-yyyy HH:mm') } }} }</span>
          </p>
          @if (snapFilters().length) {
            <p class="snap-filters">{{ 'snapshots.filtersUsed' | translate }}: {{ snapFilters().join(' · ') }}</p>
          }
          <pvx-dashboard-canvas [dashboardId]="'share'" [config]="d.config" [filters]="snap.filters" [frozen]="snap.panels" />
          <footer class="foot">{{ 'snapshots.readOnly' | translate }}</footer>
        } @else {
          @if (filters().length) {
            <pvx-filter-bar [filters]="filters()" [values]="filterValues()" [loader]="loadOptions" (changed)="setFilters($event)" (reset)="resetFilters()" />
          }
          <pvx-dashboard-canvas [dashboardId]="'share'" [config]="d.config" [refreshKey]="refreshKey()" [filters]="filterValues()" [share]="access()" (refresh)="refresh()" />
          <footer class="foot">{{ 'share.readOnly' | translate }}</footer>
        }
      } @else {
        <p class="centre">{{ 'common.loading' | translate }}</p>
      }
    </div>
  `,
  styles: [`
    .page { min-height: 100vh; padding: 24px clamp(16px, 4vw, 40px); background: var(--pvx-bg); color: var(--pvx-text); }
    .page.framed { min-height: 0; padding: 12px 16px; }
    .centre { max-width: 380px; margin: 12vh auto; text-align: center; display: flex; flex-direction: column; gap: 12px; align-items: stretch; }
    .card { padding: 32px; background: var(--pvx-bg-card); border-radius: var(--pvx-radius-lg); box-shadow: var(--pvx-shadow-md); align-items: center; }
    .card .pvx-input, .card .pvx-btn { width: 100%; min-height: 44px; }
    h1 { margin: 0; font-size: clamp(20px, 3vw, 28px); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 16px; }
    .head p { margin: 4px 0 0; color: var(--pvx-text-muted); }
    .org { font-size: 12px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--pvx-text-muted); }
    .snap { display: flex; gap: 8px; align-items: center; margin: 0 0 12px; }
    .snap-filters { margin: 0 0 12px; font-size: 13px; color: var(--pvx-text-muted); }
    .foot { margin-top: 24px; font-size: 12px; color: var(--pvx-text-faint); text-align: center; }
  `],
})
export class ShareViewComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(ShareApiService);
  readonly theme = inject(ThemeService);

  readonly framed = window.top !== window.self;
  readonly access = signal<ShareAccess>({ token: '', key: null, parent: framingParent() });
  readonly dash = signal<Extract<SharedDashboard, { needsPassword: false }> | null>(null);
  readonly needsPassword = signal(false);
  readonly error = signal('');
  readonly unlockError = signal('');
  readonly busy = signal(false);
  readonly refreshKey = signal(0);
  password = '';

  private readonly query = toSignal(this.route.queryParamMap);
  readonly filters = computed<DashboardFilter[]>(() => upgradeDashboardConfig(this.dash()?.config).filters);
  readonly givenFilters = computed<FilterValues>(() => {
    const q = this.query();
    return q ? filterValuesFromParams((k) => q.getAll(k), this.filters()) : {};
  });
  readonly filterValues = computed(() => effectiveFilterValues(this.filters(), this.givenFilters()));
  /** A snapshot's filter values as "Label: a, b", for reading only. */
  readonly snapFilters = computed(() => snapshotFilterText(this.filters(), this.dash()?.snapshot?.filters ?? {}));
  readonly loadOptions: OptionsLoader = (filterId, parents) => this.api.filterOptions(this.access(), filterId, parents);

  ngOnInit() {
    const token = this.route.snapshot.paramMap.get('token') ?? '';
    let key: string | null = null;
    try {
      key = sessionStorage.getItem(keyStore(token));
    } catch {
      /* storage blocked: the password is asked again */
    }
    this.access.update((a) => ({ ...a, token, key }));
    this.describe();
  }

  private describe() {
    this.api.describe(this.access()).subscribe({
      next: (r) => {
        this.needsPassword.set(r.needsPassword);
        if (!r.needsPassword) this.dash.set(r);
      },
      error: (e) => this.error.set(errorText(e)),
    });
  }

  unlock() {
    this.busy.set(true);
    this.unlockError.set('');
    this.api.unlock(this.access(), this.password).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.password = '';
        this.access.update((a) => ({ ...a, key: r.key }));
        try {
          if (r.key) sessionStorage.setItem(keyStore(this.access().token), r.key);
        } catch {
          /* kept only for this page */
        }
        this.describe();
      },
      error: (e) => {
        this.busy.set(false);
        this.unlockError.set(errorText(e));
      },
    });
  }

  refresh() {
    this.refreshKey.update((k) => k + 1);
  }

  setFilters(patch: FilterValues) {
    const merged = { ...this.givenFilters(), ...patch };
    this.router.navigate([], { queryParams: filterParams(this.filters(), merged), queryParamsHandling: 'merge', replaceUrl: true });
  }

  resetFilters() {
    const cleared = Object.fromEntries(this.filters().map((f) => [`f.${f.id}`, null]));
    this.router.navigate([], { queryParams: cleared, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
