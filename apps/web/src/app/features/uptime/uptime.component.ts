/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../core/services/auth.service';
import { errorText } from '../../core/services/admin-api.service';
import { formatDateTime } from '../../core/charts/format';

interface CheckResult { at: string; up: boolean; statusCode: number | null; latencyMs: number | null; tlsExpiresAt: string | null; error: string | null }
interface Check { id: string; name: string; url: string; intervalSeconds: number; enabled: boolean; results: CheckResult[] }

const INTERVALS = [30, 60, 300, 900, 3600];

/** Website checks: add the addresses to watch; the server checks each on its timer and keeps 30 days of results. */
@Component({
  selector: 'pvx-uptime',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, TranslatePipe],
  template: `
    <div class="page">
      <header class="pvx-page-head">
        <div>
          <h1>{{ 'uptime.title' | translate }}</h1>
          <p>{{ 'uptime.subtitle' | translate }}</p>
        </div>
        <a class="pvx-btn" routerLink="/templates">{{ 'uptime.template' | translate }}</a>
      </header>
      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }

      @if (canEdit()) {
        <form class="pvx-panel add" (ngSubmit)="add()">
          <label class="pvx-field"><span>{{ 'uptime.name' | translate }}</span>
            <input class="pvx-input" name="name" [(ngModel)]="name" maxlength="100" required /></label>
          <label class="pvx-field grow"><span>{{ 'uptime.url' | translate }}</span>
            <input class="pvx-input" name="url" type="url" [(ngModel)]="url" placeholder="https://www.example.com" required spellcheck="false" /></label>
          <label class="pvx-field"><span>{{ 'uptime.every' | translate }}</span>
            <select class="pvx-select" name="interval" [(ngModel)]="interval">
              @for (s of intervals; track s) { <option [ngValue]="s">{{ 'uptime.interval.' + s | translate }}</option> }
            </select></label>
          <button class="pvx-btn primary" type="submit" [disabled]="busy() || !name.trim() || !url.trim()">{{ 'uptime.add' | translate }}</button>
        </form>
      }

      <div class="pvx-panel">
        <table class="list">
          <caption class="pvx-sr-only">{{ 'uptime.title' | translate }}</caption>
          <thead><tr>
            <th scope="col">{{ 'uptime.name' | translate }}</th><th scope="col">{{ 'uptime.status' | translate }}</th>
            <th scope="col">{{ 'uptime.latency' | translate }}</th><th scope="col">{{ 'uptime.tls' | translate }}</th>
            <th scope="col">{{ 'uptime.lastChecked' | translate }}</th><th scope="col"><span class="pvx-sr-only">{{ 'uptime.actions' | translate }}</span></th>
          </tr></thead>
          <tbody>
            @for (c of checks(); track c.id) {
              <tr>
                <td><strong>{{ c.name }}</strong><br /><small class="url">{{ c.url }}</small></td>
                <td>
                  @if (!c.enabled) { <span class="badge">{{ 'uptime.paused' | translate }}</span> }
                  @else if (!c.results.length) { <span class="badge">{{ 'uptime.waiting' | translate }}</span> }
                  @else if (c.results[0].up) { <span class="badge up">{{ 'uptime.up' | translate }} · {{ c.results[0].statusCode }}</span> }
                  @else { <span class="badge down" [attr.title]="c.results[0].error">{{ 'uptime.down' | translate }}</span> <small>{{ c.results[0].error }}</small> }
                </td>
                <td class="num">{{ c.results[0]?.latencyMs ?? '—' }}@if (c.results[0]?.latencyMs !== null && c.results[0]?.latencyMs !== undefined) { ms }</td>
                <td class="num">{{ tlsDays(c) }}</td>
                <td>{{ c.results[0] ? when(c.results[0].at) : '—' }}</td>
                <td class="actions">
                  @if (canEdit()) {
                    <button type="button" class="pvx-btn small" (click)="runNow(c)">{{ 'uptime.checkNow' | translate }}</button>
                    <button type="button" class="pvx-btn small" (click)="toggle(c)">{{ (c.enabled ? 'uptime.pause' : 'uptime.resume') | translate }}</button>
                    <button type="button" class="pvx-btn small ghost" (click)="remove(c)">{{ 'uptime.remove' | translate }}</button>
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="empty">{{ 'uptime.empty' | translate }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: [`
    .page { display: grid; gap: 16px; }
    .add { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; padding: 16px; }
    .add .grow { flex: 1 1 260px; }
    .list { width: 100%; border-collapse: collapse; font-size: 14px; }
    .list th, .list td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--pvx-border); vertical-align: top; }
    .list .num { font-variant-numeric: tabular-nums; }
    .url { color: var(--pvx-text-muted); overflow-wrap: anywhere; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--pvx-bg-sunken); }
    .badge.up { background: var(--pvx-success-bg, #DCFCE7); color: var(--pvx-success, #15803D); }
    .badge.down { background: var(--pvx-danger-bg); color: var(--pvx-danger); }
    .actions { display: flex; gap: 6px; flex-wrap: wrap; }
    .empty { color: var(--pvx-text-muted); text-align: center; padding: 24px; }
    @media (max-width: 640px) { .list thead { display: none; } .list tr { display: grid; } .list td { border: 0; padding: 4px 12px; } .list tr { border-bottom: 1px solid var(--pvx-border); padding: 8px 0; } }
  `],
})
export class UptimeComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly t = inject(TranslateService);

  readonly checks = signal<Check[]>([]);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly canEdit = computed(() => this.auth.can('datasources:write'));
  readonly intervals = INTERVALS;
  name = '';
  url = '';
  interval = 60;

  ngOnInit() {
    this.load();
  }

  private load() {
    this.http.get<Check[]>('/api/uptime/checks').subscribe({ next: (c) => this.checks.set(c), error: (e) => this.error.set(errorText(e)) });
  }

  private after = {
    next: () => {
      this.busy.set(false);
      this.error.set('');
      this.load();
    },
    error: (e: unknown) => {
      this.busy.set(false);
      this.error.set(errorText(e));
    },
  };

  add() {
    this.busy.set(true);
    this.http.post('/api/uptime/checks', { name: this.name.trim(), url: this.url.trim(), intervalSeconds: this.interval }).subscribe({
      ...this.after,
      next: () => {
        this.name = '';
        this.url = '';
        this.after.next();
      },
    });
  }

  runNow(c: Check) {
    this.busy.set(true);
    this.http.post(`/api/uptime/checks/${encodeURIComponent(c.id)}/run`, {}).subscribe(this.after);
  }

  toggle(c: Check) {
    this.http.patch(`/api/uptime/checks/${encodeURIComponent(c.id)}`, { enabled: !c.enabled }).subscribe(this.after);
  }

  remove(c: Check) {
    if (!confirm(this.t.instant('uptime.confirmRemove', { name: c.name }))) return;
    this.http.delete(`/api/uptime/checks/${encodeURIComponent(c.id)}`).subscribe(this.after);
  }

  tlsDays(c: Check): string {
    const at = c.results[0]?.tlsExpiresAt;
    if (!at) return '—';
    return this.t.instant('uptime.days', { n: Math.floor((new Date(at).getTime() - Date.now()) / 86_400_000) });
  }

  when(iso: string): string {
    return formatDateTime(new Date(iso));
  }
}
