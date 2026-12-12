/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnChanges, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import type { DashboardLink } from '@paarvix/shared';
import { DashboardsApiService, type DashboardItem } from '../../../core/services/dashboards-api.service';
import { IconComponent } from '../../../core/ui/icon.component';

/** The address parameters a link carries along: the time range (t, refresh) and filter values (f.*). */
export function carriedParams(link: { keepTime?: boolean; keepFilters?: boolean }, current: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(current)) {
    if ((link.keepTime && (k === 't' || k === 'refresh')) || (link.keepFilters && k.startsWith('f.'))) out[k] = v;
  }
  return out;
}

/** Adds parameters to an address. Paths inside Paarvix and web addresses alike. */
export function withParams(url: string, params: Record<string, string[]>): string {
  const entries = Object.entries(params);
  if (!entries.length) return url;
  const [base, hash = ''] = url.split('#');
  const q = new URLSearchParams();
  for (const [k, list] of entries) for (const v of list) q.append(k, v);
  return `${base}${base.includes('?') ? '&' : '?'}${q.toString()}${hash ? `#${hash}` : ''}`;
}

/**
 * Links above a dashboard: a menu of the dashboards carrying a tag, or an address. Keep time and keep
 * filters carry the current range and filter values along.
 */
@Component({
  selector: 'pvx-dashboard-links',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, RouterLink, IconComponent],
  template: `
    <nav class="links" [attr.aria-label]="'links.title' | translate">
      @for (l of links(); track $index) {
        @if (l.kind === 'url') {
          @if (isInternal(l.url!) && !l.newTab) {
            <a class="pvx-btn small ghost" [routerLink]="path(l.url!)" [queryParams]="query(l)"><pvx-icon name="link" [size]="14" />{{ l.title }}</a>
          } @else {
            <a class="pvx-btn small ghost" [href]="href(l)" [attr.target]="l.newTab ? '_blank' : null" rel="noopener noreferrer"><pvx-icon name="link" [size]="14" />{{ l.title }}</a>
          }
        } @else {
          <details class="menu-wrap">
            <summary class="pvx-btn small ghost"><pvx-icon name="dashboards" [size]="14" />{{ l.title }}</summary>
            <ul class="menu">
              @for (d of tagged(l.tag!); track d.id) {
                <li><a [routerLink]="['/dashboards', d.id]" [queryParams]="query(l)" [attr.target]="l.newTab ? '_blank' : null">{{ d.title }}</a></li>
              } @empty {
                <li class="none">{{ 'links.noneTagged' | translate: { tag: l.tag } }}</li>
              }
            </ul>
          </details>
        }
      }
    </nav>
  `,
  styles: [`
    .links { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
    .menu-wrap { position: relative; }
    .menu-wrap summary { list-style: none; cursor: pointer; }
    .menu-wrap summary::-webkit-details-marker { display: none; }
    .menu { position: absolute; z-index: 20; top: calc(100% + 4px); left: 0; min-width: 220px; max-height: 320px; overflow: auto; margin: 0; padding: 6px;
      list-style: none; background: var(--pvx-bg-raised); border: 1px solid var(--pvx-border-strong); border-radius: var(--pvx-radius); box-shadow: var(--pvx-shadow-md); }
    .menu a { display: block; padding: 8px 10px; border-radius: var(--pvx-radius); color: inherit; text-decoration: none; min-height: 36px; }
    .menu a:hover, .menu a:focus-visible { background: var(--pvx-bg-card); }
    .none { padding: 8px 10px; color: var(--pvx-text-muted); font-size: 13px; }
  `],
})
export class DashboardLinksComponent implements OnChanges {
  readonly links = input.required<DashboardLink[]>();
  /** The current address parameters, so links can carry the time range and filters. */
  readonly params = input<Record<string, string[]>>({});
  /** This dashboard, left out of tag menus. */
  readonly selfId = input('');

  private readonly api = inject(DashboardsApiService);
  private readonly all = signal<DashboardItem[] | null>(null);
  private readonly others = computed(() => (this.all() ?? []).filter((d) => d.id !== this.selfId()));

  ngOnChanges() {
    if (this.all() === null && this.links().some((l) => l.kind === 'dashboards')) {
      this.all.set([]);
      // The server lists only dashboards this person may open.
      this.api.list().subscribe({ next: (list) => this.all.set(list), error: () => undefined });
    }
  }

  tagged(tag: string) {
    return this.others().filter((d) => d.tags.includes(tag));
  }

  isInternal(url: string) {
    return url.startsWith('/') && !url.startsWith('//');
  }

  path(url: string) {
    return url.split(/[?#]/)[0];
  }

  /** Parameters for an in-app link: those written in the link, then the carried ones. */
  query(l: DashboardLink) {
    const own: Record<string, string[]> = {};
    const qs = l.url?.includes('?') ? l.url.split('?')[1].split('#')[0] : '';
    new URLSearchParams(qs).forEach((v, k) => (own[k] = [...(own[k] ?? []), v]));
    return { ...own, ...carriedParams(l, this.params()) };
  }

  href(l: DashboardLink) {
    return withParams(l.url!, carriedParams(l, this.params()));
  }
}
