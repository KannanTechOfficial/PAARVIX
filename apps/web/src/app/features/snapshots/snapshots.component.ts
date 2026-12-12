/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { SnapshotSummary } from '@paarvix/shared';
import { errorText } from '../../core/services/admin-api.service';
import { SnapshotsApiService } from '../../core/services/snapshots-api.service';
import { IconComponent } from '../../core/ui/icon.component';

/** "12 KB", "1.4 MB": the stored (compressed) size. */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Every snapshot the person may open (those of dashboards they may open), newest first. */
@Component({
  selector: 'pvx-snapshots',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, TranslatePipe, IconComponent],
  template: `
    <div class="pvx-page">
      <header class="pvx-page-head">
        <div>
          <h1>{{ 'nav.snapshots' | translate }}</h1>
          <p>{{ 'snapshots.subtitle' | translate }}</p>
        </div>
      </header>

      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }
      @if (notice()) { <p class="pvx-note ok" role="status">{{ notice() }}</p> }

      @if (dashboardFilter()) {
        <p class="filter">{{ 'snapshots.onlyFor' | translate: { title: filterTitle() } }}
          <a [routerLink]="['/snapshots']">{{ 'snapshots.showAll' | translate }}</a></p>
      }

      @if (loaded() && !list().length) {
        <div class="pvx-empty"><p>{{ 'snapshots.empty' | translate }}</p></div>
      }

      <ul class="list">
        @for (s of list(); track s.id) {
          <li class="pvx-panel card">
            <div class="info">
              <h2><a [routerLink]="['/snapshots', s.id]">{{ s.name || s.dashboardTitle }}</a></h2>
              <p>
                @if (s.name) { <span>{{ s.dashboardTitle }}</span> · }
                <span>{{ 'snapshots.takenBy' | translate: { date: (s.createdAt | date: 'dd-MM-yyyy HH:mm'), name: s.creator.name } }}</span>
              </p>
              <p class="meta">
                <span>{{ s.expiresAt ? ('snapshots.endsOn' | translate: { date: (s.expiresAt | date: 'dd-MM-yyyy HH:mm') }) : ('snapshots.neverEnds' | translate) }}</span>
                <span>{{ size(s.sizeBytes) }}</span>
                @if (s.activeLinks) { <span class="pvx-tag">{{ 'snapshots.links' | translate: { n: s.activeLinks } }}</span> }
                @if (s.warnings) { <span class="pvx-tag warn">{{ 'snapshots.warnings' | translate: { n: s.warnings } }}</span> }
              </p>
            </div>
            <div class="actions">
              <a class="pvx-btn primary" [routerLink]="['/snapshots', s.id]" [attr.aria-label]="'snapshots.openName' | translate: { name: s.name || s.dashboardTitle }">
                {{ 'snapshots.open' | translate }}</a>
              @if (s.canDelete) {
                <button type="button" class="pvx-btn ghost" (click)="remove(s)" [attr.aria-label]="'snapshots.deleteName' | translate: { name: s.name || s.dashboardTitle }">
                  <pvx-icon name="close" [size]="18" /></button>
              }
            </div>
          </li>
        }
      </ul>
    </div>
  `,
  styles: [`
    .filter { margin: 0 0 12px; color: var(--pvx-text-muted); display: flex; gap: 12px; flex-wrap: wrap; }
    .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .card { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .card h2 { margin: 0; font-size: 16px; }
    .card h2 a { color: inherit; }
    .card p { margin: 2px 0 0; color: var(--pvx-text-muted); }
    .meta { display: flex; gap: 10px; flex-wrap: wrap; font-size: 13px; align-items: center; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  `],
})
export class SnapshotsComponent implements OnInit {
  private readonly api = inject(SnapshotsApiService);
  private readonly t = inject(TranslateService);
  private readonly route = inject(ActivatedRoute);

  readonly list = signal<SnapshotSummary[]>([]);
  readonly loaded = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly dashboardFilter = signal<string | null>(null);
  readonly filterTitle = computed(() => this.list()[0]?.dashboardTitle ?? '');

  ngOnInit() {
    this.route.queryParamMap.subscribe((q) => {
      this.dashboardFilter.set(q.get('dashboard'));
      this.load();
    });
  }

  private load() {
    this.api.list(this.dashboardFilter() ?? undefined).subscribe({
      next: (l) => {
        this.list.set(l);
        this.loaded.set(true);
      },
      error: (e) => {
        this.loaded.set(true);
        this.error.set(errorText(e));
      },
    });
  }

  size(bytes: number) {
    return sizeText(bytes);
  }

  remove(s: SnapshotSummary) {
    const name = s.name || s.dashboardTitle;
    if (!confirm(this.t.instant('snapshots.confirmDelete', { name }))) return;
    this.api.remove(s.id).subscribe({
      next: () => {
        this.notice.set(this.t.instant('snapshots.deleted', { name }));
        this.load();
      },
      error: (e) => this.error.set(errorText(e)),
    });
  }
}
