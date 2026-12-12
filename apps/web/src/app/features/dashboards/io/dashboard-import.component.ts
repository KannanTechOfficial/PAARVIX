/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { type ImportClashMode, type ImportPreview, type ImportResult, MAX_IMPORT_CHARS } from '@paarvix/shared';
import { DashboardsApiService } from '../../../core/services/dashboards-api.service';
import { errorText } from '../../../core/services/admin-api.service';
import { IconComponent } from '../../../core/ui/icon.component';

type Result = ImportResult & { failed: { uid: string; title: string; error: string }[] };

/** Import dashboards from a JSON file: choose or paste, check, map data sources, save. */
@Component({
  selector: 'pvx-dashboard-import',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, TranslatePipe, IconComponent],
  template: `
    <div class="pvx-page">
      <header class="pvx-page-head">
        <div>
          <h1>{{ 'dashboardIo.importTitle' | translate }}</h1>
          <p>{{ 'dashboardIo.importSubtitle' | translate }}</p>
        </div>
        <div class="actions"><a class="pvx-btn ghost" routerLink="/dashboards"><pvx-icon name="back" [size]="18" />{{ 'nav.dashboards' | translate }}</a></div>
      </header>

      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }

      @if (!result()) {
        <section class="pvx-panel step" aria-labelledby="io-step1">
          <h2 id="io-step1">{{ 'dashboardIo.step1' | translate }}</h2>
          <label class="pvx-field"><span>{{ 'dashboardIo.chooseFile' | translate }}</span>
            <input type="file" accept="application/json,.json,.yaml,.yml,application/yaml,text/yaml" (change)="pick($event)" /></label>
          <label class="pvx-field"><span>{{ 'dashboardIo.orPaste' | translate }}</span>
            <textarea class="pvx-input code" rows="8" name="text" [ngModel]="text()" (ngModelChange)="setText($event)" spellcheck="false"></textarea></label>
          <small>{{ 'dashboardIo.limit' | translate: { kb: limitKb } }}</small>
          <div class="row">
            <button type="button" class="pvx-btn primary" (click)="check()" [disabled]="!text().trim() || busy()">{{ 'dashboardIo.check' | translate }}</button>
          </div>
        </section>

        @if (preview(); as p) {
          <section class="pvx-panel step" aria-labelledby="io-step2">
            <h2 id="io-step2">{{ 'dashboardIo.step2' | translate }}</h2>
            <ul class="list">
              @for (d of p.dashboards; track d.uid) {
                <li>
                  <strong>{{ d.title }}</strong>
                  <span class="muted pvx-num">{{ 'dashboards.panelCount' | translate: { count: d.panels } }}</span>
                  @if (d.existing) { <span class="pvx-tag">{{ 'dashboardIo.exists' | translate: { title: d.existing.title } }}</span> }
                </li>
              }
            </ul>
            @for (w of p.warnings; track w) { <p class="pvx-note">{{ w }}</p> }

            @if (p.datasources.length) {
              <h3>{{ 'dashboardIo.mapSources' | translate }}</h3>
              @for (ds of p.datasources; track ds.ref) {
                <label class="pvx-field"><span>{{ 'dashboardIo.sourceFor' | translate: { name: ds.name, type: ds.type } }}</span>
                  <select class="pvx-select" [ngModel]="map()[ds.ref] ?? ''" (ngModelChange)="choose(ds.ref, $event)">
                    <option value="">{{ 'dashboardIo.chooseSource' | translate }}</option>
                    @for (c of ds.candidates; track c.id) { <option [value]="c.id">{{ c.name }}</option> }
                  </select>
                  @if (!ds.candidates.length) { <small class="error">{{ 'dashboardIo.noSource' | translate: { type: ds.type } }}</small> }
                </label>
              }
            }

            @if (linkMissing().length) {
              <p class="pvx-note">{{ 'dashboardIo.linkMissing' | translate: { names: linkMissing().join(', ') } }}</p>
            }

            @if (hasClash()) {
              <fieldset>
                <legend>{{ 'dashboardIo.clash' | translate }}</legend>
                <label class="pvx-check"><input type="radio" name="clash" value="copy" [ngModel]="onClash()" (ngModelChange)="onClash.set($event)" />
                  <span>{{ 'dashboardIo.clashCopy' | translate }}</span></label>
                <label class="pvx-check"><input type="radio" name="clash" value="overwrite" [ngModel]="onClash()" (ngModelChange)="onClash.set($event)" />
                  <span>{{ 'dashboardIo.clashOverwrite' | translate }}</span></label>
              </fieldset>
            }

            <div class="row">
              <button type="button" class="pvx-btn primary" (click)="save()" [disabled]="!ready() || busy()">
                <pvx-icon name="up" [size]="18" />{{ 'dashboardIo.import' | translate: { count: p.dashboards.length } }}</button>
            </div>
          </section>
        }
      } @else {
        <section class="pvx-panel step" aria-live="polite">
          <h2>{{ 'dashboardIo.done' | translate }}</h2>
          <ul class="list">
            @for (d of result()!.dashboards; track d.id) {
              <li><a [routerLink]="['/d', d.id]">{{ d.title }}</a> <span class="pvx-tag">{{ ('dashboardIo.action.' + d.action) | translate }}</span></li>
            }
          </ul>
          @if (result()!.queriesCreated) { <p>{{ 'dashboardIo.queriesCreated' | translate: { count: result()!.queriesCreated } }}</p> }
          @for (f of result()!.failed; track f.uid) { <p class="pvx-note error">{{ f.title }}: {{ f.error }}</p> }
          @for (w of result()!.warnings; track w) { <p class="pvx-note">{{ w }}</p> }
          <div class="row"><button type="button" class="pvx-btn" (click)="reset()">{{ 'dashboardIo.another' | translate }}</button></div>
        </section>
      }
    </div>
  `,
  styles: [`
    .pvx-note { margin-bottom: 12px; }
    .step { padding: 16px 20px; margin-bottom: 20px; display: flex; flex-direction: column; gap: 14px; max-width: 760px; }
    h2 { font-size: 16px; }
    h3 { font-size: 14px; }
    .code { font-family: 'JetBrains Mono', monospace; font-size: 13px; width: 100%; }
    small { font-size: 12px; color: var(--pvx-text-muted); }
    small.error { color: var(--pvx-danger, #b91c1c); }
    .row { display: flex; gap: 8px; flex-wrap: wrap; }
    .list { list-style: none; display: flex; flex-direction: column; gap: 8px; }
    .list li { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .muted { color: var(--pvx-text-muted); font-size: 13px; }
    fieldset { border: 0; display: flex; flex-direction: column; gap: 6px; }
    legend { font-size: 13px; font-weight: 700; margin-bottom: 6px; }
  `],
})
export class DashboardImportComponent {
  private readonly api = inject(DashboardsApiService);
  private readonly t = inject(TranslateService);

  readonly limitKb = Math.round(MAX_IMPORT_CHARS / 1000);
  readonly text = signal('');
  readonly preview = signal<ImportPreview | null>(null);
  readonly map = signal<Record<string, string>>({});
  readonly onClash = signal<ImportClashMode>('copy');
  readonly result = signal<Result | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');

  readonly hasClash = computed(() => !!this.preview()?.dashboards.some((d) => d.existing));
  readonly linkMissing = computed(() => (this.preview()?.queries ?? []).filter((q) => q.mode === 'link' && !q.linkTo).map((q) => q.name));
  readonly ready = computed(() => {
    const p = this.preview();
    return !!p && p.datasources.every((d) => !!this.map()[d.ref]);
  });

  setText(v: string) {
    this.text.set(v);
    this.preview.set(null);
  }

  pick(e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    if (!f) return;
    this.error.set('');
    // Characters can take more than one byte, so the server's character limit is checked again there.
    if (f.size > MAX_IMPORT_CHARS * 4) {
      this.error.set(this.t.instant('dashboardIo.tooLarge', { kb: this.limitKb }));
      input.value = '';
      return;
    }
    f.text().then((s) => {
      this.setText(s);
      this.check();
    }, () => this.error.set(this.t.instant('dashboardIo.unreadable')));
  }

  check() {
    this.error.set('');
    const text = this.text();
    if (text.length > MAX_IMPORT_CHARS) {
      this.error.set(this.t.instant('dashboardIo.tooLarge', { kb: this.limitKb }));
      return;
    }
    this.busy.set(true);
    this.api.previewImport(text).subscribe({
      next: (p) => {
        this.preview.set(p);
        const m: Record<string, string> = {};
        for (const d of p.datasources) if (d.suggested) m[d.ref] = d.suggested;
        this.map.set(m);
        this.busy.set(false);
      },
      error: (e) => {
        this.error.set(errorText(e));
        this.busy.set(false);
      },
    });
  }

  choose(ref: string, id: string) {
    this.map.update((m) => ({ ...m, [ref]: id }));
  }

  save() {
    this.error.set('');
    this.busy.set(true);
    this.api.runImport({ text: this.text(), datasourceMap: this.map(), onClash: this.onClash() }).subscribe({
      next: (r) => {
        this.result.set(r);
        this.busy.set(false);
      },
      error: (e) => {
        this.error.set(errorText(e));
        this.busy.set(false);
      },
    });
  }

  reset() {
    this.result.set(null);
    this.setText('');
    this.map.set({});
  }
}
