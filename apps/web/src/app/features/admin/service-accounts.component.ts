/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import type { ServiceAccountInfo } from '@paarvix/shared';
import { AdminApiService, type Role, errorText } from '../../core/services/admin-api.service';
import { AuthService } from '../../core/services/auth.service';
import { IconComponent } from '../../core/ui/icon.component';
import { ApiTokensComponent } from '../account/api-tokens.component';

interface Draft { name: string; description: string; roleId: string; department: string }

/** Service accounts: non-human users for scripts and other programs, each with a role and its own API tokens. */
@Component({
  selector: 'pvx-admin-service-accounts',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TranslatePipe, IconComponent, ApiTokensComponent],
  template: `
    <div class="pvx-page">
      <header class="pvx-page-head">
        <div>
          <h1>{{ 'serviceAccounts.title' | translate }}</h1>
          <p>{{ 'serviceAccounts.subtitle' | translate }} <a href="/api/docs" target="_blank" rel="noopener">{{ 'tokens.docs' | translate }}</a></p>
        </div>
        @if (canWrite()) {
          <div class="actions">
            <button class="pvx-btn primary" type="button" (click)="openAdd()" [disabled]="adding()">
              <pvx-icon name="plus" [size]="18" />{{ 'serviceAccounts.add' | translate }}
            </button>
          </div>
        }
      </header>

      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }
      @if (notice()) { <p class="pvx-note ok" role="status">{{ notice() }}</p> }

      @if (adding()) {
        <form class="pvx-panel add" (ngSubmit)="create()" #f="ngForm">
          <h2>{{ 'serviceAccounts.addTitle' | translate }}</h2>
          <div class="grid">
            <label class="pvx-field"><span>{{ 'serviceAccounts.name' | translate }}</span>
              <input class="pvx-input" name="name" [(ngModel)]="draft.name" required minlength="2" maxlength="60" autocomplete="off"
                [placeholder]="'serviceAccounts.namePlaceholder' | translate" /></label>
            <label class="pvx-field"><span>{{ 'serviceAccounts.role' | translate }}</span>
              <select class="pvx-select" name="roleId" [(ngModel)]="draft.roleId" required>
                @for (r of assignable(); track r.id) { <option [value]="r.id">{{ r.name }}</option> }
              </select>
              <small>{{ 'serviceAccounts.roleHint' | translate }}</small></label>
            <label class="pvx-field"><span>{{ 'serviceAccounts.department' | translate }}</span>
              <input class="pvx-input" name="department" [(ngModel)]="draft.department" maxlength="80" /></label>
            <label class="pvx-field"><span>{{ 'serviceAccounts.description' | translate }}</span>
              <input class="pvx-input" name="description" [(ngModel)]="draft.description" maxlength="200" /></label>
          </div>
          <div class="row-actions">
            <button class="pvx-btn primary" type="submit" [disabled]="busy() || !f.valid">{{ 'serviceAccounts.create' | translate }}</button>
            <button class="pvx-btn ghost" type="button" (click)="adding.set(false)">{{ 'common.cancel' | translate }}</button>
          </div>
        </form>
      }

      @if (loading()) {
        <p class="pvx-empty">{{ 'common.loading' | translate }}</p>
      } @else if (accounts().length === 0) {
        <p class="pvx-empty">{{ 'serviceAccounts.empty' | translate }}</p>
      } @else {
        <ul class="accounts">
          @for (a of accounts(); track a.id) {
            <li class="pvx-panel" [class.inactive]="!a.isActive">
              <div class="row">
                <div class="who">
                  <strong>{{ a.name }}</strong>
                  @if (a.description) { <span class="desc">{{ a.description }}</span> }
                  <span class="meta">
                    @if (a.department) { {{ a.department }} · }
                    {{ 'serviceAccounts.tokenCount' | translate: { count: a.activeTokens } }}
                  </span>
                </div>
                <div class="controls">
                  @if (canWrite()) {
                    <label class="pvx-sr-only" [for]="'sa-role-' + a.id">{{ 'serviceAccounts.role' | translate }}</label>
                    <select class="pvx-select inline" [id]="'sa-role-' + a.id" [ngModel]="a.role?.id" (ngModelChange)="changeRole(a, $event)" [disabled]="busy()">
                      @for (r of assignable(); track r.id) { <option [value]="r.id">{{ r.name }}</option> }
                    </select>
                  } @else {
                    <span class="pvx-tag">{{ a.role?.name }}</span>
                  }
                  @if (a.isActive) { <span class="pvx-tag ok">{{ 'serviceAccounts.active' | translate }}</span> }
                  @else { <span class="pvx-tag">{{ 'serviceAccounts.disabled' | translate }}</span> }
                  <button type="button" class="pvx-btn small ghost" (click)="toggleOpen(a.id)" [attr.aria-expanded]="open() === a.id"
                    [attr.aria-controls]="'sa-tokens-' + a.id">{{ 'serviceAccounts.tokens' | translate }}</button>
                  @if (canWrite()) {
                    <button type="button" class="pvx-btn small" [class.danger]="a.isActive" (click)="toggleActive(a)" [disabled]="busy()">
                      {{ (a.isActive ? 'serviceAccounts.disable' : 'serviceAccounts.enable') | translate }}</button>
                    <button type="button" class="pvx-btn small ghost" (click)="remove(a)" [disabled]="busy()"
                      [attr.aria-label]="'serviceAccounts.removeNamed' | translate: { name: a.name }">{{ 'serviceAccounts.remove' | translate }}</button>
                  }
                </div>
              </div>
              @if (open() === a.id) {
                <div class="tokens" [id]="'sa-tokens-' + a.id">
                  <pvx-api-tokens [url]="'/api/service-accounts/' + a.id + '/tokens'" [canCreate]="canWrite() && a.isActive" [idBase]="'sa-' + a.id" />
                </div>
              }
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: [`
    .add { padding: 20px 24px; margin-bottom: 24px; }
    .add h2 { font-size: 16px; font-weight: 600; margin-bottom: 16px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px 20px; }
    .row-actions { display: flex; gap: 8px; margin-top: 20px; }
    .pvx-note { margin-bottom: 16px; }
    .accounts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
    .accounts > li { padding: 16px 20px; }
    .accounts > li.inactive { opacity: .75; }
    .row { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; align-items: center; }
    .who { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .desc { font-size: 14px; }
    .meta { font-size: 13px; color: var(--pvx-text-muted); }
    .controls { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .pvx-select.inline { min-height: 34px; width: auto; min-width: 150px; }
    .tokens { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--pvx-border); }
  `],
})
export class ServiceAccountsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly api = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly t = inject(TranslateService);

  readonly accounts = signal<ServiceAccountInfo[]>([]);
  readonly roles = signal<Role[]>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly adding = signal(false);
  readonly open = signal<string | null>(null);
  readonly error = signal('');
  readonly notice = signal('');
  readonly canWrite = computed(() => this.auth.can('users:write'));
  /** Never Super Admin; the API refuses it too, and any role with a permission the admin lacks. */
  readonly assignable = computed(() => this.roles().filter((r) => r.key !== 'super_admin'));

  draft: Draft = { name: '', description: '', roleId: '', department: '' };

  ngOnInit() {
    this.load();
  }

  private load() {
    forkJoin({ accounts: this.http.get<ServiceAccountInfo[]>('/api/service-accounts'), roles: this.api.roles() }).subscribe({
      next: ({ accounts, roles }) => {
        this.accounts.set(accounts);
        this.roles.set(roles);
        this.loading.set(false);
        this.busy.set(false);
      },
      error: (e) => {
        this.error.set(errorText(e));
        this.loading.set(false);
        this.busy.set(false);
      },
    });
  }

  private done(message: string) {
    this.error.set('');
    this.notice.set(message);
    this.load();
  }

  private fail(e: unknown) {
    this.busy.set(false);
    this.notice.set('');
    this.error.set(errorText(e));
  }

  openAdd() {
    const viewer = this.roles().find((r) => r.key === 'viewer');
    this.draft = { name: '', description: '', roleId: viewer?.id ?? this.assignable()[0]?.id ?? '', department: '' };
    this.adding.set(true);
  }

  create() {
    this.busy.set(true);
    const d = this.draft;
    this.http.post<ServiceAccountInfo>('/api/service-accounts', {
      name: d.name.trim(), roleId: d.roleId, description: d.description.trim() || undefined, department: d.department.trim() || null,
    }).subscribe({
      next: (a) => {
        this.adding.set(false);
        this.open.set(a.id);
        this.done(this.t.instant('serviceAccounts.added', { name: a.name }));
      },
      error: (e) => this.fail(e),
    });
  }

  toggleOpen(id: string) {
    this.open.set(this.open() === id ? null : id);
  }

  changeRole(a: ServiceAccountInfo, roleId: string) {
    this.busy.set(true);
    this.http.patch<ServiceAccountInfo>(`/api/service-accounts/${a.id}`, { roleId }).subscribe({
      next: (r) => this.done(this.t.instant('serviceAccounts.roleChanged', { name: r.name, role: r.role?.name ?? '' })),
      error: (e) => {
        this.fail(e);
        this.load();
      },
    });
  }

  toggleActive(a: ServiceAccountInfo) {
    this.busy.set(true);
    this.http.patch<ServiceAccountInfo>(`/api/service-accounts/${a.id}`, { isActive: !a.isActive }).subscribe({
      next: (r) => this.done(this.t.instant(r.isActive ? 'serviceAccounts.enabled' : 'serviceAccounts.disabledNotice', { name: r.name })),
      error: (e) => this.fail(e),
    });
  }

  remove(a: ServiceAccountInfo) {
    if (!confirm(this.t.instant('serviceAccounts.removeConfirm', { name: a.name }))) return;
    this.busy.set(true);
    this.http.delete(`/api/service-accounts/${a.id}`).subscribe({
      next: () => this.done(this.t.instant('serviceAccounts.removed', { name: a.name })),
      error: (e) => this.fail(e),
    });
  }
}
