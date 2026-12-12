/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { type SnapshotDocument, type SnapshotSummary, upgradeDashboardConfig } from '@paarvix/shared';
import { AuthService } from '../../core/services/auth.service';
import { errorText } from '../../core/services/admin-api.service';
import { SnapshotsApiService } from '../../core/services/snapshots-api.service';
import { IconComponent } from '../../core/ui/icon.component';
import { DashboardCanvasComponent } from '../dashboards/viewer/dashboard-canvas.component';
import { SharePanelComponent } from '../dashboards/share/share-panel.component';
import { snapshotFilterText } from '../dashboards/share/share-view.component';

/** One snapshot inside the app: the kept rows, drawn like the dashboard was. Nothing is queried. */
@Component({
  selector: 'pvx-snapshot-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, TranslatePipe, IconComponent, DashboardCanvasComponent, SharePanelComponent],
  template: `
    <div class="pvx-page">
      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }
      @if (doc(); as d) {
        <header class="pvx-page-head">
          <div>
            <h1>{{ d.name || d.title }}</h1>
            <p>
              @if (d.name) { {{ d.title }} · }
              {{ 'snapshots.takenBy' | translate: { date: (d.createdAt | date: 'dd-MM-yyyy HH:mm'), name: d.summary.creator.name } }}
            </p>
          </div>
          <div class="actions">
            <a class="pvx-btn" [routerLink]="['/d', d.summary.dashboardId]">{{ 'snapshots.openLive' | translate }}</a>
            @if (canShare()) {
              <button type="button" class="pvx-btn" [class.primary]="showShare()" (click)="showShare.set(!showShare())" [attr.aria-expanded]="showShare()">
                <pvx-icon name="share" [size]="18" />{{ 'snapshots.shareLink' | translate }}</button>
            }
            @if (d.summary.canDelete) {
              <button type="button" class="pvx-btn ghost" (click)="remove(d.summary)"><pvx-icon name="close" [size]="18" />{{ 'snapshots.delete' | translate }}</button>
            }
          </div>
        </header>

        <p class="pvx-note snap" role="note">
          <pvx-icon name="lock" [size]="16" />
          <span>{{ 'snapshots.frozenAt' | translate: { date: (d.createdAt | date: 'dd-MM-yyyy HH:mm') } }} ·
            {{ d.expiresAt ? ('snapshots.endsOn' | translate: { date: (d.expiresAt | date: 'dd-MM-yyyy HH:mm') }) : ('snapshots.neverEnds' | translate) }}</span>
        </p>
        @if (d.summary.warnings) { <p class="pvx-note warn" role="status">{{ 'snapshots.warningsHint' | translate: { n: d.summary.warnings } }}</p> }
        @if (filterText().length) { <p class="filters">{{ 'snapshots.filtersUsed' | translate }}: {{ filterText().join(' · ') }}</p> }

        @if (showShare()) {
          <pvx-share-panel [dashboardId]="d.summary.dashboardId" [snapshotId]="d.summary.id" [title]="d.name || d.title" (closed)="showShare.set(false)" />
        }

        <pvx-dashboard-canvas [dashboardId]="d.summary.dashboardId" [config]="d.config" [filters]="d.filters" [frozen]="d.panels" />
      } @else if (!error()) {
        <p>{{ 'common.loading' | translate }}</p>
      }
    </div>
  `,
  styles: [`
    .snap { display: flex; gap: 8px; align-items: center; margin: 0 0 12px; }
    .filters { margin: 0 0 12px; font-size: 13px; color: var(--pvx-text-muted); }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  `],
})
export class SnapshotViewComponent implements OnInit {
  private readonly api = inject(SnapshotsApiService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly t = inject(TranslateService);

  readonly doc = signal<(SnapshotDocument & { summary: SnapshotSummary }) | null>(null);
  readonly error = signal('');
  readonly showShare = signal(false);
  readonly canShare = computed(() => this.auth.can('dashboards:write') && !this.auth.user()?.locked);
  readonly filterText = computed(() => {
    const d = this.doc();
    return d ? snapshotFilterText(upgradeDashboardConfig(d.config).filters, d.filters) : [];
  });

  ngOnInit() {
    this.route.paramMap.subscribe((p) => {
      this.doc.set(null);
      this.error.set('');
      this.api.get(p.get('id') ?? '').subscribe({ next: (d) => this.doc.set(d), error: (e) => this.error.set(errorText(e)) });
    });
  }

  remove(s: SnapshotSummary) {
    const name = this.doc()?.name || this.doc()?.title || '';
    if (!confirm(this.t.instant('snapshots.confirmDelete', { name }))) return;
    this.api.remove(s.id).subscribe({
      next: () => void this.router.navigate(['/snapshots'], { queryParams: { dashboard: s.dashboardId } }),
      error: (e) => this.error.set(errorText(e)),
    });
  }
}
