/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { ShareLinkView, ShareScope } from '@paarvix/shared';
import { DashboardsApiService } from '../../../core/services/dashboards-api.service';
import { SnapshotsApiService } from '../../../core/services/snapshots-api.service';
import { type Role, errorText } from '../../../core/services/admin-api.service';
import { IconComponent } from '../../../core/ui/icon.component';

const DAY = 86_400_000;

/**
 * Makes and revokes share links for one dashboard. A link's full address is shown once, when it is made;
 * only its first characters are kept on screen afterwards, like a key.
 */
@Component({
  selector: 'pvx-share-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, DatePipe, TranslatePipe, IconComponent],
  template: `
    <section class="pvx-panel share" [attr.aria-label]="'share.title' | translate">
      <div class="head">
        <h2>{{ 'share.title' | translate }}</h2>
        <button type="button" class="pvx-btn small ghost" (click)="closed.emit()" [attr.aria-label]="'common.cancel' | translate"><pvx-icon name="close" [size]="16" /></button>
      </div>
      <p class="hint">{{ (snapshotId() ? 'snapshots.linkHint' : 'share.hint') | translate }}</p>
      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }

      @if (made(); as m) {
        <div class="made" role="status">
          <strong>{{ 'share.madeTitle' | translate }}</strong>
          <p class="hint">{{ 'share.onlyOnce' | translate }}</p>
          <label class="pvx-field"><span>{{ 'share.link' | translate }}</span>
            <span class="copy-row"><input class="pvx-input" readonly [value]="url(m.token!)" (focus)="$any($event.target).select()" />
              <button type="button" class="pvx-btn small" (click)="copy(url(m.token!))"><pvx-icon name="copy" [size]="16" />{{ 'share.copy' | translate }}</button></span></label>
          @if (m.allowedDomains.length) {
            <label class="pvx-field"><span>{{ 'share.embed' | translate }}</span>
              <span class="copy-row"><textarea class="pvx-input code" readonly rows="3" [value]="snippet(m.token!)" (focus)="$any($event.target).select()"></textarea>
                <button type="button" class="pvx-btn small" (click)="copy(snippet(m.token!))"><pvx-icon name="copy" [size]="16" />{{ 'share.copy' | translate }}</button></span>
              <small>{{ 'share.embedHint' | translate: { sites: m.allowedDomains.join(', ') } }}</small></label>
          }
          @if (copied()) { <small role="status">{{ 'share.copied' | translate }}</small> }
        </div>
      }

      <form class="form" (ngSubmit)="create()">
        <label class="pvx-field"><span>{{ 'share.label' | translate }}</span>
          <input class="pvx-input" name="label" [(ngModel)]="label" maxlength="80" [placeholder]="'share.labelHint' | translate" /></label>
        @if (!snapshotId()) {
        <label class="pvx-field"><span>{{ 'share.runAs' | translate }}</span>
          <select class="pvx-select" name="scope" [(ngModel)]="scopeChoice">
            <option value="creator">{{ 'share.asMe' | translate }}</option>
            @for (r of roles(); track r.id) { <option [value]="'role:' + r.id">{{ 'share.asRole' | translate: { role: r.name } }}</option> }
          </select>
          <small>{{ 'share.runAsHint' | translate }}</small></label>
        }
        <label class="pvx-field"><span>{{ 'share.password' | translate }}</span>
          <input class="pvx-input" name="password" type="password" autocomplete="new-password" [(ngModel)]="password" maxlength="200"
            [placeholder]="'share.passwordHint' | translate" /></label>
        <label class="pvx-field"><span>{{ 'share.expires' | translate }}</span>
          <select class="pvx-select" name="expiry" [(ngModel)]="expiry">
            <option value="">{{ 'share.never' | translate }}</option>
            <option value="1">{{ 'share.days' | translate: { count: 1 } }}</option>
            <option value="7">{{ 'share.days' | translate: { count: 7 } }}</option>
            <option value="30">{{ 'share.days' | translate: { count: 30 } }}</option>
            <option value="90">{{ 'share.days' | translate: { count: 90 } }}</option>
          </select></label>
        <label class="pvx-field wide"><span>{{ 'share.sites' | translate }}</span>
          <textarea class="pvx-input" name="sites" rows="2" [(ngModel)]="sites" placeholder="https://college.example.edu"></textarea>
          <small>{{ 'share.sitesHint' | translate }}</small></label>
        <div class="wide"><button type="submit" class="pvx-btn primary" [disabled]="busy()"><pvx-icon name="share" [size]="16" />{{ 'share.make' | translate }}</button></div>
      </form>

      @if (links().length) {
        <h3>{{ 'share.existing' | translate }}</h3>
        <ul class="links">
          @for (l of links(); track l.id) {
            <li [class.ended]="ended(l)">
              <div>
                <strong>{{ l.label || ('share.untitled' | translate) }}</strong> <code>{{ l.tokenStart }}…</code>
                <div class="meta">
                  <span>{{ l.scope === 'role' ? ('share.asRole' | translate: { role: l.roleName }) : ('share.asPerson' | translate: { name: l.creator.name }) }}</span>
                  @if (l.hasPassword) { <span class="pvx-tag">{{ 'share.hasPassword' | translate }}</span> }
                  @if (l.allowedDomains.length) { <span class="pvx-tag">{{ 'share.embeddable' | translate }}</span> }
                  @if (l.revokedAt) { <span class="pvx-tag">{{ 'share.revoked' | translate }}</span> }
                  @else if (l.expiresAt) { <span>{{ (expired(l) ? 'share.expiredOn' : 'share.expiresOn') | translate: { date: (l.expiresAt | date: 'dd-MM-yyyy HH:mm') } }}</span> }
                  @if (l.lastUsedAt) { <span>{{ 'share.lastUsed' | translate: { date: (l.lastUsedAt | date: 'dd-MM-yyyy HH:mm') } }}</span> }
                </div>
              </div>
              @if (!l.revokedAt) {
                <button type="button" class="pvx-btn small danger" (click)="revoke(l)">{{ 'share.revoke' | translate }}</button>
              }
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: [`
    .share { margin-bottom: 16px; }
    .head { display: flex; align-items: center; justify-content: space-between; }
    .head h2 { margin: 0; font-size: 18px; }
    h3 { font-size: 15px; margin: 20px 0 8px; }
    .hint, small { color: var(--pvx-text-muted); font-size: 13px; }
    .form { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin-top: 12px; }
    .wide { grid-column: 1 / -1; }
    .made { padding: 12px; margin: 12px 0; border: 1px solid var(--pvx-good); background: var(--pvx-good-bg); border-radius: var(--pvx-radius); display: flex; flex-direction: column; gap: 8px; }
    .copy-row { display: flex; gap: 8px; align-items: flex-start; }
    .copy-row .pvx-input { flex: 1; min-width: 0; }
    .code { font-family: var(--pvx-font-code); font-size: 12px; }
    .links { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .links li { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 12px; border: 1px solid var(--pvx-border); border-radius: var(--pvx-radius); }
    .links li.ended { opacity: 0.6; }
    .meta { display: flex; flex-wrap: wrap; gap: 8px; font-size: 13px; color: var(--pvx-text-muted); margin-top: 4px; }
    code { font-family: var(--pvx-font-code); font-size: 12px; color: var(--pvx-text-muted); }
  `],
})
export class SharePanelComponent implements OnInit {
  readonly dashboardId = input.required<string>();
  readonly title = input('');
  readonly roles = input<Role[]>([]);
  /** Set: the links open this snapshot (frozen data) instead of the live dashboard, so there is no "run as" choice. */
  readonly snapshotId = input<string | null>(null);
  readonly closed = output<void>();

  private readonly api = inject(DashboardsApiService);
  private readonly snapshots = inject(SnapshotsApiService);
  private readonly t = inject(TranslateService);

  readonly links = signal<ShareLinkView[]>([]);
  readonly made = signal<ShareLinkView | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly copied = signal(false);

  label = '';
  scopeChoice = 'creator';
  password = '';
  expiry = '';
  sites = '';

  ngOnInit() {
    this.load();
  }

  private load() {
    const sid = this.snapshotId();
    (sid ? this.snapshots.links(sid) : this.api.shares(this.dashboardId())).subscribe({ next: (l) => this.links.set(l), error: (e) => this.error.set(errorText(e)) });
  }

  url(token: string) {
    return `${location.origin}/s/${encodeURIComponent(token)}`;
  }

  /** The iframe to paste into an allowed site. The page itself refuses any site not on the list. */
  snippet(token: string) {
    const title = (this.title() || 'Paarvix dashboard').replace(/"/g, '&quot;');
    return `<iframe src="${this.url(token)}" title="${title}" width="100%" height="640" style="border:0" loading="lazy" referrerpolicy="strict-origin"></iframe>`;
  }

  async copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      /* the text is selected in the box, so it can be copied by hand */
    }
  }

  create() {
    this.busy.set(true);
    this.error.set('');
    const scope: ShareScope = this.scopeChoice.startsWith('role:') ? 'role' : 'creator';
    const days = Number(this.expiry);
    const sid = this.snapshotId();
    const body = {
      label: this.label.trim(),
      scope,
      roleId: scope === 'role' ? this.scopeChoice.slice(5) : null,
      password: this.password || undefined,
      expiresAt: days > 0 ? new Date(Date.now() + days * DAY).toISOString() : null,
      allowedDomains: this.sites.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean),
    };
    (sid ? this.snapshots.createLink(sid, body) : this.api.createShare(this.dashboardId(), body)).subscribe({
      next: (l) => {
        this.busy.set(false);
        this.made.set(l);
        this.label = '';
        this.password = '';
        this.load();
      },
      error: (e) => {
        this.busy.set(false);
        this.error.set(errorText(e));
      },
    });
  }

  revoke(l: ShareLinkView) {
    if (!confirm(this.t.instant('share.confirmRevoke', { name: l.label || l.tokenStart }))) return;
    const sid = this.snapshotId();
    (sid ? this.snapshots.revokeLink(sid, l.id) : this.api.revokeShare(this.dashboardId(), l.id)).subscribe({
      next: () => {
        if (this.made()?.id === l.id) this.made.set(null);
        this.load();
      },
      error: (e) => this.error.set(errorText(e)),
    });
  }

  expired(l: ShareLinkView) {
    return !!l.expiresAt && new Date(l.expiresAt).getTime() <= Date.now();
  }

  ended(l: ShareLinkView) {
    return !!l.revokedAt || this.expired(l);
  }
}
