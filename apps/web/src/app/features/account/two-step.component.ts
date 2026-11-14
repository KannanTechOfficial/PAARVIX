/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, inject, input, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../core/services/auth.service';

interface Status { enabled: boolean; enabledAt: string | null; recoveryCodesLeft: number }
interface Enrolment { qr: string; secret: string; uri: string }

type Step = 'idle' | 'scan' | 'codes' | 'disable' | 'regenerate';

/** "My account" section for two-step sign-in with an authenticator app. */
@Component({
  selector: 'pvx-two-step',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TranslatePipe],
  template: `
    <section class="pvx-panel box" aria-labelledby="twostep-h">
      <div class="head">
        <div>
          <h2 id="twostep-h">{{ 'account.twoStep.title' | translate }}
            @if (status()?.enabled) { <span class="pill">{{ 'account.twoStep.on' | translate }}</span> }
          </h2>
          <p class="hint">{{ 'account.twoStep.hint' | translate }}</p>
        </div>
      </div>

      @if (required() && !status()?.enabled) {
        <p class="pvx-note warn" role="alert">{{ 'account.twoStep.required' | translate }}</p>
      }
      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }

      @switch (step()) {
        @case ('scan') {
          @if (enrolment(); as e) {
            <ol class="steps">
              <li>{{ 'account.twoStep.stepApp' | translate }}</li>
              <li>{{ 'account.twoStep.stepScan' | translate }}
                <div class="qr"><img [src]="e.qr" width="220" height="220" [alt]="'account.twoStep.qrAlt' | translate" /></div>
                <p class="hint">{{ 'account.twoStep.manual' | translate }}</p>
                <code class="secret" aria-label="secret">{{ e.secret }}</code>
              </li>
              <li>{{ 'account.twoStep.stepCode' | translate }}
                <form class="row" (ngSubmit)="confirm()">
                  <label class="pvx-sr-only" for="ts-code">{{ 'auth.twoStep.codeLabel' | translate }}</label>
                  <input id="ts-code" class="pvx-input code" name="code" [(ngModel)]="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="123456" required />
                  <button class="pvx-btn primary" type="submit" [disabled]="busy() || !code.trim()">{{ 'account.twoStep.turnOn' | translate }}</button>
                  <button class="pvx-btn ghost" type="button" (click)="cancel()">{{ 'common.cancel' | translate }}</button>
                </form>
              </li>
            </ol>
          }
        }
        @case ('codes') {
          <p class="pvx-note ok" role="status">{{ 'account.twoStep.codesIntro' | translate }}</p>
          <ul class="codes">
            @for (c of codes(); track c) { <li><code>{{ c }}</code></li> }
          </ul>
          <div class="row">
            <button class="pvx-btn" type="button" (click)="copyCodes()">{{ 'account.twoStep.copy' | translate }}</button>
            <button class="pvx-btn" type="button" (click)="downloadCodes()">{{ 'account.twoStep.download' | translate }}</button>
            <button class="pvx-btn primary" type="button" (click)="done()">{{ 'account.twoStep.saved' | translate }}</button>
          </div>
        }
        @case ('disable') {
          <form class="stack" (ngSubmit)="disable()">
            <label class="pvx-field"><span>{{ 'auth.password' | translate }}</span>
              <input class="pvx-input" type="password" name="pw" [(ngModel)]="password" autocomplete="current-password" required /></label>
            <label class="pvx-field"><span>{{ 'account.twoStep.codeOrRecovery' | translate }}</span>
              <input class="pvx-input code" name="code" [(ngModel)]="code" autocomplete="one-time-code" maxlength="11" required /></label>
            <div class="row">
              <button class="pvx-btn danger" type="submit" [disabled]="busy() || !password || !code.trim()">{{ 'account.twoStep.turnOff' | translate }}</button>
              <button class="pvx-btn ghost" type="button" (click)="cancel()">{{ 'common.cancel' | translate }}</button>
            </div>
          </form>
        }
        @case ('regenerate') {
          <form class="stack" (ngSubmit)="regenerate()">
            <p class="hint">{{ 'account.twoStep.regenerateHint' | translate }}</p>
            <label class="pvx-field"><span>{{ 'auth.twoStep.codeLabel' | translate }}</span>
              <input class="pvx-input code" name="code" [(ngModel)]="code" inputmode="numeric" autocomplete="one-time-code" maxlength="11" required /></label>
            <div class="row">
              <button class="pvx-btn primary" type="submit" [disabled]="busy() || !code.trim()">{{ 'account.twoStep.regenerate' | translate }}</button>
              <button class="pvx-btn ghost" type="button" (click)="cancel()">{{ 'common.cancel' | translate }}</button>
            </div>
          </form>
        }
        @default {
          @if (status(); as s) {
            @if (s.enabled) {
              <p class="hint">{{ 'account.twoStep.codesLeft' | translate: { count: s.recoveryCodesLeft } }}</p>
              <div class="row">
                <button class="pvx-btn" type="button" (click)="open('regenerate')">{{ 'account.twoStep.regenerate' | translate }}</button>
                <button class="pvx-btn danger ghost" type="button" (click)="open('disable')">{{ 'account.twoStep.turnOff' | translate }}</button>
              </div>
            } @else {
              <button class="pvx-btn primary" type="button" (click)="start()" [disabled]="busy()">{{ 'account.twoStep.setUp' | translate }}</button>
            }
          } @else {
            <p class="pvx-empty">{{ 'common.loading' | translate }}</p>
          }
        }
      }
    </section>
  `,
  styles: [`
    .box { padding: 20px; margin-bottom: 20px; }
    h2 { font-size: 17px; font-weight: 650; display: flex; align-items: center; gap: 8px; }
    .hint { margin-top: 4px; color: var(--pvx-text-muted); font-size: 14px; max-width: 60ch; }
    .head { margin-bottom: 12px; }
    .pill { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--pvx-good) 14%, transparent); color: var(--pvx-good); }
    .steps { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 14px; font-size: 15px; }
    .qr { margin: 10px 0; padding: 10px; background: #fff; border-radius: var(--pvx-radius); width: max-content; }
    .qr img { display: block; }
    .secret { display: inline-block; margin-top: 6px; padding: 6px 10px; border-radius: 6px; background: var(--pvx-bg-sunken, var(--pvx-bg)); font: 600 15px var(--pvx-font-mono); letter-spacing: .08em; overflow-wrap: anywhere; user-select: all; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-top: 10px; }
    .stack { display: flex; flex-direction: column; gap: 12px; max-width: 360px; }
    .code { font-family: var(--pvx-font-mono); letter-spacing: .15em; max-width: 180px; }
    .codes { list-style: none; padding: 0; margin: 12px 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; }
    .codes code { font: 600 15px var(--pvx-font-mono); }
  `],
})
export class TwoStepComponent implements OnInit {
  /** True when the organisation requires two-step sign-in for this person. */
  readonly required = input(false);

  private readonly http = inject(HttpClient);
  private readonly t = inject(TranslateService);
  private readonly auth = inject(AuthService);

  readonly status = signal<Status | null>(null);
  readonly step = signal<Step>('idle');
  readonly enrolment = signal<Enrolment | null>(null);
  readonly codes = signal<string[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  code = '';
  password = '';

  ngOnInit() {
    this.load();
  }

  private load() {
    this.http.get<Status>('/api/auth/2fa').subscribe({
      next: (s) => this.status.set(s),
      error: (e) => this.fail(e),
    });
  }

  private fail(e: unknown) {
    this.busy.set(false);
    this.error.set((e as HttpErrorResponse)?.error?.message || this.t.instant('account.twoStep.error'));
  }

  open(step: Step) {
    this.code = '';
    this.password = '';
    this.error.set('');
    this.step.set(step);
  }

  cancel() {
    this.enrolment.set(null);
    this.open('idle');
  }

  start() {
    this.busy.set(true);
    this.error.set('');
    this.http.post<Enrolment>('/api/auth/2fa/enrol', {}).subscribe({
      next: (e) => {
        this.busy.set(false);
        this.enrolment.set(e);
        this.open('scan');
      },
      error: (e) => this.fail(e),
    });
  }

  confirm() {
    this.busy.set(true);
    this.error.set('');
    this.http.post<{ recoveryCodes: string[] }>('/api/auth/2fa/confirm', { code: this.code.replace(/\s/g, '') }).subscribe({
      next: (r) => this.showCodes(r.recoveryCodes),
      error: (e) => this.fail(e),
    });
  }

  regenerate() {
    this.busy.set(true);
    this.error.set('');
    this.http.post<{ recoveryCodes: string[] }>('/api/auth/2fa/recovery-codes', { code: this.code.replace(/\s/g, '') }).subscribe({
      next: (r) => this.showCodes(r.recoveryCodes),
      error: (e) => this.fail(e),
    });
  }

  private showCodes(codes: string[]) {
    this.busy.set(false);
    this.enrolment.set(null);
    this.codes.set(codes);
    this.open('codes');
  }

  disable() {
    this.busy.set(true);
    this.error.set('');
    this.http.post('/api/auth/2fa/disable', { password: this.password, code: this.code.replace(/\s/g, '') }).subscribe({
      next: () => {
        this.busy.set(false);
        this.open('idle');
        this.load();
        this.auth.reloadUser().subscribe();
      },
      error: (e) => this.fail(e),
    });
  }

  copyCodes() {
    void navigator.clipboard?.writeText(this.codes().join('\n')).catch(() => undefined);
  }

  downloadCodes() {
    const text = `${this.t.instant('account.twoStep.fileHeading')}\n\n${this.codes().join('\n')}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'paarvix-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  }

  /** The codes are never shown again; the account now has two-step sign-in. */
  done() {
    this.codes.set([]);
    this.open('idle');
    this.load();
    this.auth.reloadUser().subscribe();
  }
}
