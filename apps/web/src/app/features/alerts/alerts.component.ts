/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { errorText } from '../../core/services/admin-api.service';
import { AuthService } from '../../core/services/auth.service';

interface Rule {
  id: string;
  name: string;
  queryId: string;
  condition: 'threshold' | 'change' | 'nodata';
  column: string;
  operator: 'gt' | 'lt' | 'eq';
  threshold: number | null;
  changePercent: number | null;
  scheduleKind: 'interval' | 'cron';
  intervalMinutes: number;
  cron: string | null;
  recipients: string[];
  cooldownMinutes: number;
  forMinutes: number;
  enabled: boolean;
  state: 'ok' | 'pending' | 'firing' | 'error';
  lastValue: number | null;
  lastRunAt: string | null;
  nextRunAt: string;
  lastError: string | null;
  query?: { name: string };
  owner?: { name: string };
}

interface AlertEvent {
  id: string;
  status: string;
  value: number | null;
  message: string;
  sentTo: string[];
  createdAt: string;
  rule: { name: string };
}

interface SavedQuery {
  id: string;
  name: string;
}

interface Draft {
  id: string | null;
  name: string;
  queryId: string;
  condition: Rule['condition'];
  column: string;
  operator: Rule['operator'];
  threshold: number | null;
  changePercent: number | null;
  scheduleKind: Rule['scheduleKind'];
  intervalMinutes: number;
  cron: string;
  recipients: string;
  cooldownMinutes: number;
  forMinutes: number;
  enabled: boolean;
}

const blank = (): Draft => ({
  id: null, name: '', queryId: '', condition: 'threshold', column: '', operator: 'gt', threshold: null, changePercent: 20,
  scheduleKind: 'interval', intervalMinutes: 60, cron: '0 9 * * 1-5', recipients: '', cooldownMinutes: 60, forMinutes: 0, enabled: true,
});

interface Smtp {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  from: string;
  hasPassword: boolean;
  source: 'settings' | 'env' | 'none';
}

/** Email alerts on saved queries, their history, and (for a Super Admin) the mail server settings. */
@Component({
  selector: 'pvx-alerts',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, FormsModule, TranslatePipe],
  template: `
    <div class="pvx-page">
      <header class="pvx-page-head">
        <div>
          <h1>{{ 'alerts.title' | translate }}</h1>
          <p>{{ 'alerts.subtitle' | translate }}</p>
        </div>
        <button class="pvx-btn primary" type="button" (click)="startNew()">{{ 'alerts.add' | translate }}</button>
      </header>

      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }
      @if (notice()) { <p class="pvx-note ok" role="status">{{ notice() }}</p> }
      <p class="hint">{{ 'alerts.ownerNote' | translate }}</p>

      @if (draft(); as d) {
        <form class="pvx-panel section" (ngSubmit)="save()">
          <h2>{{ (d.id ? 'alerts.edit' : 'alerts.add') | translate }}</h2>
          @if (!queries().length) { <p class="hint">{{ 'alerts.noQueries' | translate }}</p> }
          <div class="grid">
            <label class="pvx-field"><span>{{ 'alerts.name' | translate }}</span>
              <input class="pvx-input" name="name" [(ngModel)]="d.name" maxlength="100" required /></label>
            <label class="pvx-field"><span>{{ 'alerts.query' | translate }}</span>
              <select class="pvx-select" name="queryId" [(ngModel)]="d.queryId" required>
                <option value="">{{ 'alerts.chooseQuery' | translate }}</option>
                @for (q of queries(); track q.id) { <option [value]="q.id">{{ q.name }}</option> }
              </select></label>
            <label class="pvx-field"><span>{{ 'alerts.condition' | translate }}</span>
              <select class="pvx-select" name="condition" [(ngModel)]="d.condition">
                @for (c of conditions; track c) { <option [value]="c">{{ 'alerts.conditions.' + c | translate }}</option> }
              </select></label>
            @if (d.condition !== 'nodata') {
              <label class="pvx-field"><span>{{ 'alerts.column' | translate }}</span>
                <input class="pvx-input" name="column" [(ngModel)]="d.column" maxlength="200" />
                <small>{{ 'alerts.columnHint' | translate }}</small></label>
            }
            @if (d.condition === 'threshold') {
              <label class="pvx-field"><span>{{ 'alerts.operator' | translate }}</span>
                <select class="pvx-select" name="operator" [(ngModel)]="d.operator">
                  @for (o of operators; track o) { <option [value]="o">{{ 'alerts.operators.' + o | translate }}</option> }
                </select></label>
              <label class="pvx-field"><span>{{ 'alerts.threshold' | translate }}</span>
                <input class="pvx-input" name="threshold" type="number" [(ngModel)]="d.threshold" /></label>
            }
            @if (d.condition === 'change') {
              <label class="pvx-field"><span>{{ 'alerts.changePercent' | translate }}</span>
                <input class="pvx-input" name="changePercent" type="number" min="1" [(ngModel)]="d.changePercent" /></label>
            }
            <label class="pvx-field"><span>{{ 'alerts.schedule' | translate }}</span>
              <select class="pvx-select" name="scheduleKind" [(ngModel)]="d.scheduleKind">
                <option value="interval">{{ 'alerts.scheduleKinds.interval' | translate }}</option>
                <option value="cron">{{ 'alerts.scheduleKinds.cron' | translate }}</option>
              </select></label>
            @if (d.scheduleKind === 'interval') {
              <label class="pvx-field"><span>{{ 'alerts.interval' | translate }}</span>
                <input class="pvx-input" name="interval" type="number" min="1" [(ngModel)]="d.intervalMinutes" /></label>
            } @else {
              <label class="pvx-field"><span>{{ 'alerts.cron' | translate }}</span>
                <input class="pvx-input mono" name="cron" [(ngModel)]="d.cron" />
                <small>{{ 'alerts.cronHint' | translate }}</small></label>
            }
            <label class="pvx-field wide"><span>{{ 'alerts.recipients' | translate }}</span>
              <input class="pvx-input" name="recipients" [(ngModel)]="d.recipients" autocomplete="off" />
              <small>{{ 'alerts.recipientsHint' | translate }}</small></label>
            <label class="pvx-field"><span>{{ 'alerts.forMinutes' | translate }}</span>
              <input class="pvx-input" name="forMinutes" type="number" min="0" max="1440" [(ngModel)]="d.forMinutes" />
              <small>{{ 'alerts.forMinutesHint' | translate }}</small></label>
            <label class="pvx-field"><span>{{ 'alerts.cooldown' | translate }}</span>
              <input class="pvx-input" name="cooldown" type="number" min="0" [(ngModel)]="d.cooldownMinutes" />
              <small>{{ 'alerts.cooldownHint' | translate }}</small></label>
            <label class="check"><input type="checkbox" name="enabled" [(ngModel)]="d.enabled" /> {{ 'alerts.enabled' | translate }}</label>
          </div>
          <div class="row-actions">
            <button class="pvx-btn primary" type="submit" [disabled]="busy()">{{ 'alerts.save' | translate }}</button>
            <button class="pvx-btn" type="button" (click)="draft.set(null)">{{ 'alerts.cancel' | translate }}</button>
          </div>
        </form>
      }

      <section class="pvx-panel section">
        @for (r of rules(); track r.id) {
          <div class="rule">
            <div class="top">
              <span>
                <span class="badge" [class]="r.state">{{ 'alerts.state.' + r.state | translate }}</span>
                <strong>{{ r.name }}</strong> <small>· {{ r.query?.name }}</small>
                @if (!r.enabled) { <small> · off</small> }
              </span>
              <span class="actions">
                <button class="pvx-btn" type="button" (click)="run(r)" [disabled]="busy()">{{ 'alerts.runNow' | translate }}</button>
                <button class="pvx-btn" type="button" (click)="edit(r)">{{ 'common.edit' | translate }}</button>
                <button class="pvx-btn" type="button" (click)="showHistory(r.id)">{{ 'alerts.history' | translate }}</button>
                <button class="pvx-btn danger" type="button" (click)="remove(r)">{{ 'alerts.remove' | translate }}</button>
              </span>
            </div>
            <p class="meta">
              {{ 'alerts.lastRun' | translate }}: {{ r.lastRunAt ? (r.lastRunAt | date: 'dd-MM-yyyy HH:mm') : ('alerts.never' | translate) }}
              · {{ 'alerts.nextRun' | translate }}: {{ r.nextRunAt | date: 'dd-MM-yyyy HH:mm' }}
              @if (r.lastValue !== null) { · {{ 'alerts.value' | translate }}: <span class="pvx-num">{{ r.lastValue }}</span> }
              @if (r.owner && isSuper()) { · {{ 'alerts.owner' | translate }}: {{ r.owner.name }} }
            </p>
            @if (r.lastError) { <p class="pvx-note error">{{ r.lastError }}</p> }
          </div>
        } @empty {
          <p class="pvx-empty">{{ 'alerts.empty' | translate }}</p>
        }
      </section>

      <section class="pvx-panel section">
        <h2>{{ 'alerts.history' | translate }}</h2>
        @for (e of events(); track e.id) {
          <div class="event">
            <span class="badge" [class]="e.status">{{ 'alerts.status.' + e.status | translate }}</span>
            <strong>{{ e.rule.name }}</strong> <small>{{ e.createdAt | date: 'dd-MM-yyyy HH:mm' }}</small>
            <p>{{ e.message }}</p>
            @if (e.sentTo.length) { <small>{{ 'alerts.sentTo' | translate }}: {{ e.sentTo.join(', ') }}</small> }
          </div>
        } @empty {
          <p class="pvx-empty">{{ 'alerts.historyEmpty' | translate }}</p>
        }
      </section>

      @if (isSuper() && smtp(); as s) {
        <form class="pvx-panel section" (ngSubmit)="saveSmtp()">
          <h2>{{ 'admin.settings.smtp.title' | translate }}</h2>
          <p class="hint">{{ 'admin.settings.smtp.hint' | translate }}</p>
          @if (s.source === 'env') { <p class="hint">{{ 'admin.settings.smtp.fromEnv' | translate }}</p> }
          @if (s.source === 'none') { <p class="pvx-note error">{{ 'admin.settings.smtp.notSet' | translate }}</p> }
          <div class="grid">
            <label class="pvx-field"><span>{{ 'admin.settings.smtp.host' | translate }}</span>
              <input class="pvx-input" name="host" [(ngModel)]="s.host" autocomplete="off" /></label>
            <label class="pvx-field"><span>{{ 'admin.settings.smtp.port' | translate }}</span>
              <input class="pvx-input" name="port" type="number" [(ngModel)]="s.port" /></label>
            <label class="pvx-field"><span>{{ 'admin.settings.smtp.user' | translate }}</span>
              <input class="pvx-input" name="user" [(ngModel)]="s.user" autocomplete="off" /></label>
            <label class="pvx-field"><span>{{ 'admin.settings.smtp.password' | translate }}</span>
              <input class="pvx-input" name="password" type="password" [(ngModel)]="smtpPassword" autocomplete="new-password" />
              @if (s.hasPassword) { <small>{{ 'admin.settings.smtp.passwordSet' | translate }}</small> }</label>
            <label class="pvx-field"><span>{{ 'admin.settings.smtp.from' | translate }}</span>
              <input class="pvx-input" name="from" [(ngModel)]="s.from" autocomplete="off" /></label>
            <label class="check"><input type="checkbox" name="secure" [(ngModel)]="s.secure" /> {{ 'admin.settings.smtp.secure' | translate }}</label>
          </div>
          <div class="row-actions">
            <button class="pvx-btn primary" type="submit" [disabled]="busy()">{{ 'admin.settings.smtp.save' | translate }}</button>
          </div>
          <div class="grid test">
            <label class="pvx-field"><span>{{ 'admin.settings.smtp.testTo' | translate }}</span>
              <input class="pvx-input" name="testTo" type="email" [(ngModel)]="testTo" /></label>
            <button class="pvx-btn" type="button" (click)="testSmtp()" [disabled]="busy()">{{ 'admin.settings.smtp.test' | translate }}</button>
          </div>
        </form>
      }
    </div>
  `,
  styles: [`
    .section { padding: 20px 24px; margin-bottom: 20px; }
    h2 { font-size: 16px; font-weight: 600; margin-bottom: 16px; }
    .hint { color: var(--pvx-text-muted); font-size: 14px; margin: 0 0 16px; max-width: 70ch; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px 20px; align-items: end; }
    .wide { grid-column: 1 / -1; }
    .test { margin-top: 20px; }
    .check { display: flex; gap: 10px; align-items: center; font-size: 14px; }
    .mono { font-family: var(--pvx-font-code); }
    .row-actions, .actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
    .actions { margin-top: 0; }
    .rule, .event { padding: 12px 0; border-bottom: 1px solid var(--pvx-border); overflow-wrap: anywhere; }
    .rule:last-child, .event:last-child { border-bottom: 0; }
    .top { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; align-items: center; }
    .meta, .event small { color: var(--pvx-text-muted); font-size: 13px; }
    .event p { margin: 4px 0; font-size: 14px; }
    .badge { display: inline-block; margin-right: 8px; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600;
      background: color-mix(in srgb, var(--pvx-primary) 12%, transparent); color: var(--pvx-link); }
    .badge.pending { background: var(--pvx-warn-bg); color: var(--pvx-warn-text); }
    .badge.firing, .badge.fired, .badge.renotified, .badge.error { background: var(--pvx-danger-bg); color: var(--pvx-danger); }
    .badge.ok, .badge.resolved { background: color-mix(in srgb, var(--pvx-accent, #14B8A6) 15%, transparent); }
  `],
})
export class AlertsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly t = inject(TranslateService);
  private readonly auth = inject(AuthService);

  readonly conditions = ['threshold', 'change', 'nodata'] as const;
  readonly operators = ['gt', 'lt', 'eq'] as const;
  readonly rules = signal<Rule[]>([]);
  readonly events = signal<AlertEvent[]>([]);
  readonly queries = signal<SavedQuery[]>([]);
  readonly draft = signal<Draft | null>(null);
  readonly smtp = signal<Smtp | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly isSuper = computed(() => this.auth.isSuperAdmin());
  smtpPassword = '';
  testTo = '';

  ngOnInit() {
    this.load();
    this.http.get<SavedQuery[]>('/api/queries').subscribe({ next: (q) => this.queries.set(q), error: () => undefined });
    if (this.isSuper()) this.http.get<Smtp>('/api/alerts/smtp').subscribe({ next: (s) => this.smtp.set(s), error: () => undefined });
  }

  load() {
    this.http.get<Rule[]>('/api/alerts').subscribe({ next: (r) => this.rules.set(r), error: (e) => this.fail(e, 'alerts.errLoad') });
    this.showHistory();
  }

  showHistory(ruleId?: string) {
    const q = ruleId ? `?ruleId=${encodeURIComponent(ruleId)}` : '';
    this.http.get<AlertEvent[]>(`/api/alerts/history${q}`).subscribe({ next: (e) => this.events.set(e), error: () => undefined });
  }

  startNew() {
    this.draft.set(blank());
  }

  edit(r: Rule) {
    this.draft.set({ ...blank(), ...r, cron: r.cron ?? '', recipients: r.recipients.join(', ') });
  }

  private done(key: string) {
    this.busy.set(false);
    this.error.set('');
    this.notice.set(this.t.instant(key));
  }

  private fail(e: unknown, key: string) {
    this.busy.set(false);
    this.notice.set('');
    this.error.set(errorText(e, this.t.instant(key)));
  }

  save() {
    const d = this.draft();
    if (!d) return;
    const { id, ...body } = d;
    this.busy.set(true);
    const req = id ? this.http.patch(`/api/alerts/${id}`, body) : this.http.post('/api/alerts', body);
    req.subscribe({
      next: () => {
        this.draft.set(null);
        this.done('alerts.saved');
        this.load();
      },
      error: (e) => this.fail(e, 'alerts.errSave'),
    });
  }

  run(r: Rule) {
    this.busy.set(true);
    this.http.post<{ message: string }>(`/api/alerts/${r.id}/run`, {}).subscribe({
      next: (res) => {
        this.busy.set(false);
        this.error.set('');
        this.notice.set(`${this.t.instant('alerts.ran')} ${res.message}`);
        this.load();
      },
      error: (e) => this.fail(e, 'alerts.errSave'),
    });
  }

  remove(r: Rule) {
    if (!confirm(this.t.instant('common.confirm'))) return;
    this.http.delete(`/api/alerts/${r.id}`).subscribe({ next: () => this.load(), error: (e) => this.fail(e, 'alerts.errSave') });
  }

  saveSmtp() {
    const s = this.smtp();
    if (!s) return;
    this.busy.set(true);
    this.http.put<Smtp>('/api/alerts/smtp', { ...s, password: this.smtpPassword }).subscribe({
      next: (fresh) => {
        this.smtp.set(fresh);
        this.smtpPassword = '';
        this.done('admin.settings.smtp.saved');
      },
      error: (e) => this.fail(e, 'alerts.errSave'),
    });
  }

  testSmtp() {
    this.busy.set(true);
    this.http.post('/api/alerts/smtp/test', { to: this.testTo }).subscribe({
      next: () => this.done('admin.settings.smtp.testSent'),
      error: (e) => this.fail(e, 'alerts.errSave'),
    });
  }
}
