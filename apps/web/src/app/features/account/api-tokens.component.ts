/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, inject, input, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { API_TOKEN_EXPIRY_CHOICES, type ApiTokenInfo, type CreatedApiToken } from '@paarvix/shared';
import { errorText } from '../../core/services/admin-api.service';
import { formatDateTime } from '../../core/charts/format';

interface Row extends ApiTokenInfo { state: 'active' | 'expired' | 'revoked'; created: string; expires: string | null; lastUsed: string | null }

/**
 * Lists, makes and revokes API tokens at one address: "/api/tokens" for the signed-in person,
 * or "/api/service-accounts/<id>/tokens" for a service account. A new token is shown once.
 */
@Component({
  selector: 'pvx-api-tokens',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TranslatePipe],
  template: `
    @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }

    @if (created(); as c) {
      <div class="pvx-note ok made" role="status">
        <p><strong>{{ 'tokens.madeTitle' | translate: { name: c.name } }}</strong></p>
        <p>{{ 'tokens.madeHint' | translate }}</p>
        <div class="secret">
          <label class="pvx-sr-only" [for]="idBase() + '-secret'">{{ 'tokens.token' | translate }}</label>
          <input class="pvx-input code" [id]="idBase() + '-secret'" [value]="c.token" readonly (focus)="$any($event.target).select()" spellcheck="false" />
          <button type="button" class="pvx-btn small primary" (click)="copy(c.token)">{{ (copied() ? 'tokens.copied' : 'tokens.copy') | translate }}</button>
          <button type="button" class="pvx-btn small ghost" (click)="created.set(null)">{{ 'tokens.done' | translate }}</button>
        </div>
        <p class="hint">{{ 'tokens.useHint' | translate }} <code>Authorization: Bearer {{ c.prefix }}…</code></p>
      </div>
    }

    @if (canCreate()) {
      @if (adding()) {
        <form class="add" (ngSubmit)="create()" #f="ngForm">
          <label class="pvx-field"><span>{{ 'tokens.name' | translate }}</span>
            <input class="pvx-input" name="name" [(ngModel)]="name" required minlength="2" maxlength="60" autocomplete="off"
              [placeholder]="'tokens.namePlaceholder' | translate" /></label>
          <label class="pvx-field"><span>{{ 'tokens.expiry' | translate }}</span>
            <select class="pvx-select" name="expiry" [(ngModel)]="expiry">
              @for (d of expiryChoices; track d) {
                <option [ngValue]="d">{{ (d === 0 ? 'tokens.never' : 'tokens.days') | translate: { days: d } }}</option>
              }
            </select></label>
          <label class="check"><input type="checkbox" name="readOnly" [(ngModel)]="readOnly" />
            <span>{{ 'tokens.readOnly' | translate }}<small>{{ 'tokens.readOnlyHint' | translate }}</small></span></label>
          <div class="row-actions">
            <button class="pvx-btn primary" type="submit" [disabled]="busy() || !f.valid">{{ 'tokens.create' | translate }}</button>
            <button class="pvx-btn ghost" type="button" (click)="adding.set(false)">{{ 'common.cancel' | translate }}</button>
          </div>
        </form>
      } @else {
        <button type="button" class="pvx-btn small" (click)="openAdd()">{{ 'tokens.new' | translate }}</button>
      }
    }

    @if (loading()) {
      <p class="pvx-empty">{{ 'common.loading' | translate }}</p>
    } @else if (rows().length === 0) {
      <p class="hint none">{{ 'tokens.none' | translate }}</p>
    } @else {
      <ul class="list">
        @for (t of rows(); track t.id) {
          <li [class.gone]="t.state !== 'active'">
            <div class="info">
              <strong>{{ t.name }} <code>{{ t.prefix }}…</code>
                @if (t.readOnly) { <span class="pvx-tag">{{ 'tokens.readOnlyTag' | translate }}</span> }
                @if (t.state === 'revoked') { <span class="pvx-tag">{{ 'tokens.revokedTag' | translate }}</span> }
                @if (t.state === 'expired') { <span class="pvx-tag">{{ 'tokens.expiredTag' | translate }}</span> }
              </strong>
              <span class="meta">
                {{ 'tokens.createdOn' | translate: { date: t.created } }} ·
                @if (t.expires) { {{ 'tokens.expiresOn' | translate: { date: t.expires } }} } @else { {{ 'tokens.noExpiry' | translate }} } ·
                @if (t.lastUsed) { {{ 'tokens.lastUsed' | translate: { date: t.lastUsed } }} @if (t.lastUsedIp) { ({{ t.lastUsedIp }}) } }
                @else { {{ 'tokens.neverUsed' | translate }} }
              </span>
            </div>
            @if (t.state === 'active' && canCreate()) {
              <button type="button" class="pvx-btn small danger" (click)="revoke(t)" [disabled]="busy()"
                [attr.aria-label]="'tokens.revokeNamed' | translate: { name: t.name }">{{ 'tokens.revoke' | translate }}</button>
            }
          </li>
        }
      </ul>
    }
  `,
  styles: [`
    :host { display: block; }
    .pvx-note { margin-bottom: 12px; }
    .made p { margin: 0 0 6px; }
    .secret { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 8px 0; }
    .secret .pvx-input { flex: 1 1 320px; min-width: 0; }
    .code, code { font-family: var(--pvx-font-code); font-size: 13px; }
    .add { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px 16px; align-items: end; margin: 12px 0; }
    .check { display: flex; gap: 8px; align-items: flex-start; font-size: 14px; }
    .check span { display: flex; flex-direction: column; gap: 2px; }
    .check small { color: var(--pvx-text-muted); font-size: 12px; }
    .row-actions { display: flex; gap: 8px; grid-column: 1 / -1; }
    .hint { margin-top: 4px; color: var(--pvx-text-muted); font-size: 14px; }
    .none { margin-top: 12px; }
    .list { list-style: none; margin: 12px 0 0; padding: 0; }
    li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 0; border-top: 1px solid var(--pvx-border); }
    li.gone { opacity: .7; }
    .info { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .info strong { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 15px; }
    .meta { font-size: 13px; color: var(--pvx-text-muted); overflow-wrap: anywhere; }
  `],
})
export class ApiTokensComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly t = inject(TranslateService);

  /** Where the tokens live, e.g. "/api/tokens". */
  readonly url = input.required<string>();
  /** Off when the viewer may only look. */
  readonly canCreate = input(true);
  /** Makes element ids unique when several lists are on one page. */
  readonly idBase = input('tok');

  readonly expiryChoices = API_TOKEN_EXPIRY_CHOICES;
  readonly rows = signal<Row[]>([]);
  readonly created = signal<CreatedApiToken | null>(null);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly adding = signal(false);
  readonly copied = signal(false);
  readonly error = signal('');

  name = '';
  expiry: number = 90;
  readOnly = false;

  ngOnInit() {
    this.load();
  }

  private load() {
    this.http.get<ApiTokenInfo[]>(this.url()).subscribe({
      next: (list) => {
        const now = Date.now();
        this.rows.set(list.map((r) => ({
          ...r,
          state: r.revokedAt ? 'revoked' : r.expiresAt && new Date(r.expiresAt).getTime() <= now ? 'expired' : 'active',
          created: formatDateTime(new Date(r.createdAt)),
          expires: r.expiresAt ? formatDateTime(new Date(r.expiresAt), false) : null,
          lastUsed: r.lastUsedAt ? formatDateTime(new Date(r.lastUsedAt)) : null,
        })));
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

  openAdd() {
    this.name = '';
    this.expiry = 90;
    this.readOnly = false;
    this.adding.set(true);
  }

  create() {
    this.busy.set(true);
    this.error.set('');
    this.http.post<CreatedApiToken>(this.url(), { name: this.name.trim(), expiresInDays: this.expiry || undefined, readOnly: this.readOnly }).subscribe({
      next: (c) => {
        this.adding.set(false);
        this.copied.set(false);
        this.created.set(c);
        this.load();
      },
      error: (e) => {
        this.busy.set(false);
        this.error.set(errorText(e));
      },
    });
  }

  revoke(row: Row) {
    if (!confirm(this.t.instant('tokens.revokeConfirm', { name: row.name }))) return;
    this.busy.set(true);
    this.http.delete(`${this.url()}/${encodeURIComponent(row.id)}`).subscribe({
      next: () => this.load(),
      error: (e) => {
        this.busy.set(false);
        this.error.set(errorText(e));
      },
    });
  }

  copy(text: string) {
    navigator.clipboard?.writeText(text).then(() => this.copied.set(true), () => undefined);
  }
}
