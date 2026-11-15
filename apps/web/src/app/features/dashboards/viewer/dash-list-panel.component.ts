/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import type { DashListOptions } from '@paarvix/shared';
import { DashboardsApiService, type DashboardItem, dashboardRoute } from '../../../core/services/dashboards-api.service';

const RECENT_KEY = 'pvx.recentDashboards';

function readIds(key: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 50) : [];
  } catch {
    return [];
  }
}

function writeIds(key: string, ids: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(ids.slice(0, 50)));
  } catch {
    /* private window: the list simply is not remembered */
  }
}

/** Remembers, in this browser only, that a dashboard was opened. */
export function rememberDashboardVisit(id: string) {
  writeIds(RECENT_KEY, [id, ...readIds(RECENT_KEY).filter((x) => x !== id)]);
}

/**
 * Dashboard list panel: recently opened, starred (stars are kept on the server for each person), or a search
 * by title; optionally only one folder or one tag. The server only returns dashboards this viewer may open.
 */
@Component({
  selector: 'pvx-dash-list-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslatePipe],
  template: `
    @if (disabled()) {
      <p class="muted">{{ 'panelx.dashlist.unavailable' | translate }}</p>
    } @else if (!items().length) {
      <p class="muted">{{ 'panelx.dashlist.empty.' + (options().show ?? 'recent') | translate }}</p>
    } @else {
      <ul>
        @for (d of items(); track d.id) {
          <li>
            <a [routerLink]="route(d)">{{ d.title }}</a>
            <button type="button" class="star" [class.on]="d.starred" (click)="toggleFav(d)" [attr.aria-pressed]="d.starred"
              [attr.aria-label]="'panelx.dashlist.favourite' | translate: { title: d.title }">
              <span aria-hidden="true">{{ d.starred ? '★' : '☆' }}</span>
            </button>
          </li>
        }
      </ul>
    }
  `,
  styles: [`
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    li { display: flex; align-items: center; gap: 6px; padding: 6px 0; border-top: 1px solid var(--pvx-border); }
    li:first-child { border-top: 0; }
    a { flex: 1; color: var(--pvx-text); text-decoration: none; font-weight: 500; }
    a:hover, a:focus-visible { text-decoration: underline; }
    .star { display: inline-flex; padding: 4px; border: 0; background: none; color: var(--pvx-text-muted); cursor: pointer; border-radius: 6px; }
    .star.on { color: #F97316; }
    .muted { color: var(--pvx-text-muted); font-size: 13px; }
  `],
})
export class DashListPanelComponent implements OnInit {
  readonly options = input<DashListOptions>({});
  readonly disabled = input(false);
  private readonly api = inject(DashboardsApiService);
  private readonly all = signal<DashboardItem[]>([]);

  ngOnInit() {
    if (this.disabled()) return;
    this.api.migrateLocalStars(() => this.api.list().subscribe({ next: (list) => this.all.set(list), error: () => this.all.set([]) }));
  }

  readonly items = computed(() => {
    const o = this.options();
    let list = this.all();
    if (o.tag) {
      const tag = new RegExp(`(^|\\s)#${o.tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\b|$)`, 'i');
      const t = o.tag.toLowerCase();
      list = list.filter((d) => (d.tags ?? []).includes(t) || tag.test(d.description ?? ''));
    }
    if (o.folderId) list = list.filter((d) => d.folderId === o.folderId);
    if (o.show === 'favourites') {
      list = list.filter((d) => d.starred).sort((a, b) => a.title.localeCompare(b.title));
    } else if (o.show === 'search') {
      const q = (o.search ?? '').toLowerCase();
      list = list.filter((d) => !q || d.title.toLowerCase().includes(q)).sort((a, b) => a.title.localeCompare(b.title));
    } else {
      const recent = readIds(RECENT_KEY);
      list = list.filter((d) => recent.includes(d.id)).sort((a, b) => recent.indexOf(a.id) - recent.indexOf(b.id));
    }
    return list.slice(0, o.limit ?? 10);
  });

  route(d: DashboardItem) {
    return dashboardRoute(d);
  }

  /** Changes at once; goes back if the server refuses. */
  toggleFav(d: DashboardItem) {
    const on = !d.starred;
    const set = (v: boolean) => this.all.update((list) => list.map((x) => (x.id === d.id ? { ...x, starred: v } : x)));
    set(on);
    this.api.star(d.id, on).subscribe({ error: () => set(!on) });
  }
}
