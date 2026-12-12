/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ACCEPT, fileProblem, sendForm, serverMessage, type UploadKind } from './upload.util';

type Kind = 'excel' | 'csv' | 'gsheet' | 'mysql' | 'postgres' | 'mssql' | 'sqlite' | 'rest' | 'json' | 'prometheus' | 'uptime' | 'clickhouse' | 'influxdb' | 'demo';

const KINDS: Kind[] = ['excel', 'csv', 'gsheet', 'mysql', 'postgres', 'mssql', 'sqlite', 'rest', 'json', 'prometheus', 'clickhouse', 'influxdb', 'uptime', 'demo'];
const REQUIRED: Record<Kind, string[]> = {
  excel: ['name'],
  csv: ['name'],
  gsheet: ['name', 'link'],
  mysql: ['name', 'host', 'database', 'user'],
  postgres: ['name', 'host', 'database', 'user'],
  mssql: ['name', 'host', 'database', 'user'],
  sqlite: ['name'],
  rest: ['name', 'url'],
  json: ['name', 'data'],
  prometheus: ['name', 'url'],
  uptime: ['name'],
  clickhouse: ['name', 'url'],
  influxdb: ['name', 'url', 'database'],
  demo: ['name'],
};
// The server refuses anything under 15 minutes; 0 means "do not refresh by itself".
const SYNC_CHOICES = [0, 15, 30, 60, 360, 1440];

/** "Name: value" lines to a header map. Returns null when a line is not in that shape. */
function parseHeaders(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const at = line.indexOf(':');
    if (at < 1) return null;
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}

/** Chooser and form for adding a source. Secrets are never pre-filled and are cleared after saving. */
@Component({
  selector: 'pvx-source-form',
  standalone: true,
  imports: [ReactiveFormsModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="card" [formGroup]="form" (ngSubmit)="submit()" novalidate>
      <h3>{{ 'datasources.add' | translate }}</h3>

      <div class="kinds" role="group" [attr.aria-label]="'datasources.chooseType' | translate">
        @for (k of kinds; track k) {
          <button type="button" [attr.aria-pressed]="kind() === k" (click)="choose(k)">
            {{ 'datasources.type.' + k | translate }}
          </button>
        }
      </div>

      <label>{{ 'datasources.name' | translate }}
        <input formControlName="name" autocomplete="off" [attr.aria-required]="true" /></label>

      @switch (kind()) {
        @case ('excel') {
          <label>{{ 'datasources.excelFile' | translate }}
            <input #fileInput type="file" [accept]="accept.excel" (change)="pick($event, 'excel')" /></label>
          <p class="hint">{{ 'datasources.excelHint' | translate }}</p>
          <p class="hint">{{ 'datasources.headerNote' | translate }}</p>
        }
        @case ('csv') {
          <label>{{ 'datasources.csvFile' | translate }}
            <input #fileInput type="file" [accept]="accept.csv" (change)="pick($event, 'csv')" /></label>
          <p class="hint">{{ 'datasources.csvHint' | translate }}</p>
        }
        @case ('sqlite') {
          <fieldset class="choice">
            <legend>{{ 'datasources.sqliteFrom' | translate }}</legend>
            <label class="check"><input type="radio" formControlName="sqliteMode" value="upload" /> {{ 'datasources.sqliteUpload' | translate }}</label>
            <label class="check"><input type="radio" formControlName="sqliteMode" value="path" /> {{ 'datasources.sqlitePath' | translate }}</label>
          </fieldset>
          @if (sqliteMode() === 'upload') {
            <label>{{ 'datasources.sqliteFile' | translate }}
              <input #fileInput type="file" [accept]="accept.sqlite" (change)="pick($event, 'sqlite')" /></label>
            <p class="hint">{{ 'datasources.sqliteHint' | translate }}</p>
          } @else {
            <label>{{ 'datasources.sqlitePathLabel' | translate }}
              <input formControlName="path" autocomplete="off" spellcheck="false" class="mono" placeholder="/srv/data/college.sqlite" /></label>
            <p class="hint">{{ 'datasources.sqlitePathHint' | translate }}</p>
          }
        }
        @case ('gsheet') {
          <label>{{ 'datasources.sheetLink' | translate }}
            <input formControlName="link" type="url" autocomplete="off" [attr.aria-required]="true" /></label>
          <p class="hint">{{ 'datasources.sheetHint' | translate }}</p>
          <label>{{ 'datasources.serviceKey' | translate }}
            <textarea formControlName="serviceAccount" rows="3" autocomplete="off" spellcheck="false"></textarea></label>
          <p class="hint">{{ 'datasources.serviceKeyHint' | translate }}</p>
          <label>{{ 'datasources.refresh' | translate }}
            <select formControlName="syncMinutes">
              @for (m of syncChoices; track m) {
                <option [ngValue]="m">{{ m === 0 ? ('datasources.refreshOff' | translate) : (m + ' ' + ('datasources.minutes' | translate)) }}</option>
              }
            </select></label>
          <p class="hint">{{ 'datasources.headerNote' | translate }}</p>
        }
        @case ('rest') {
          <p class="hint">{{ 'datasources.restHint' | translate }}</p>
          <div class="pair">
            <label>{{ 'datasources.method' | translate }}
              <select formControlName="method"><option value="GET">GET</option><option value="POST">POST</option></select></label>
            <label>{{ 'datasources.url' | translate }}
              <input formControlName="url" type="url" autocomplete="off" spellcheck="false" placeholder="https://api.example.com/v1/students" [attr.aria-required]="true" /></label>
          </div>
          <label>{{ 'datasources.headers' | translate }}
            <textarea formControlName="headers" rows="2" autocomplete="off" spellcheck="false" placeholder="Accept-Language: en"></textarea></label>
          @if (method() === 'POST') {
            <label>{{ 'datasources.body' | translate }}
              <textarea formControlName="body" rows="3" autocomplete="off" spellcheck="false" placeholder='{ "term": "2026" }'></textarea></label>
          }
          <label>{{ 'datasources.rowsPath' | translate }}
            <input formControlName="rowsPath" autocomplete="off" spellcheck="false" class="mono" placeholder="$.data.items" /></label>
          <p class="hint">{{ 'datasources.rowsPathHint' | translate }}</p>

          <label>{{ 'datasources.auth' | translate }}
            <select formControlName="authType">
              @for (a of authTypes; track a) { <option [value]="a">{{ 'datasources.authType.' + a | translate }}</option> }
            </select></label>
          @if (authType() === 'basic') {
            <label>{{ 'datasources.authUser' | translate }}
              <input formControlName="authUser" autocomplete="off" /></label>
          }
          @if (authType() === 'apikey') {
            <div class="pair">
              <label>{{ 'datasources.keyName' | translate }}
                <input formControlName="keyName" autocomplete="off" spellcheck="false" placeholder="X-API-Key" /></label>
              <label>{{ 'datasources.keyIn' | translate }}
                <select formControlName="keyIn">
                  <option value="header">{{ 'datasources.keyInHeader' | translate }}</option>
                  <option value="query">{{ 'datasources.keyInQuery' | translate }}</option>
                </select></label>
            </div>
          }
          @if (authType() !== 'none') {
            <label>{{ 'datasources.authSecret' | translate }}
              <input formControlName="authSecret" type="password" autocomplete="new-password" /></label>
            <p class="hint">{{ 'datasources.authSecretHint' | translate }}</p>
          }

          <label>{{ 'datasources.paging' | translate }}
            <select formControlName="pageType">
              @for (p of pageTypes; track p) { <option [value]="p">{{ 'datasources.pagingType.' + p | translate }}</option> }
            </select></label>
          @if (pageType() !== 'none') {
            <div class="pair">
              <label>{{ 'datasources.pageParam' | translate }}
                <input formControlName="pageParam" autocomplete="off" spellcheck="false" /></label>
              <label>{{ 'datasources.maxPages' | translate }}
                <input formControlName="maxPages" type="number" inputmode="numeric" min="1" max="50" /></label>
            </div>
            @if (pageType() === 'cursor') {
              <label>{{ 'datasources.cursorPath' | translate }}
                <input formControlName="cursorPath" autocomplete="off" spellcheck="false" class="mono" placeholder="$.next" /></label>
            } @else {
              <div class="pair">
                <label>{{ 'datasources.sizeParam' | translate }}
                  <input formControlName="sizeParam" autocomplete="off" spellcheck="false" placeholder="limit" /></label>
                <label>{{ 'datasources.pageSize' | translate }}
                  <input formControlName="pageSize" type="number" inputmode="numeric" min="1" /></label>
              </div>
            }
          }
        }
        @case ('prometheus') {
          <p class="hint">{{ 'datasources.promHint' | translate }}</p>
          <label>{{ 'datasources.promUrl' | translate }}
            <input formControlName="url" type="url" autocomplete="off" spellcheck="false" placeholder="http://prometheus:9090" [attr.aria-required]="true" /></label>
          <p class="hint">{{ 'datasources.promLanHint' | translate }}</p>
          <label>{{ 'datasources.auth' | translate }}
            <select formControlName="authType">
              @for (a of promAuthTypes; track a) { <option [value]="a">{{ 'datasources.authType.' + a | translate }}</option> }
            </select></label>
          @if (authType() === 'basic') {
            <label>{{ 'datasources.authUser' | translate }}
              <input formControlName="authUser" autocomplete="off" /></label>
          }
          @if (authType() === 'basic' || authType() === 'bearer') {
            <label>{{ 'datasources.authSecret' | translate }}
              <input formControlName="authSecret" type="password" autocomplete="new-password" /></label>
            <p class="hint">{{ 'datasources.authSecretHint' | translate }}</p>
          }
        }
        @case ('clickhouse') {
          <p class="hint">{{ 'datasources.chHint' | translate }}</p>
          <label>{{ 'datasources.promUrl' | translate }}
            <input formControlName="url" type="url" autocomplete="off" spellcheck="false" placeholder="http://clickhouse:8123" [attr.aria-required]="true" /></label>
          <p class="hint">{{ 'datasources.chLanHint' | translate }}</p>
          <label>{{ 'datasources.chDatabase' | translate }}
            <input formControlName="database" autocomplete="off" spellcheck="false" placeholder="default" /></label>
          <label>{{ 'datasources.user' | translate }}
            <input formControlName="user" autocomplete="off" placeholder="default" /></label>
          <label>{{ 'datasources.password' | translate }}
            <input formControlName="password" type="password" autocomplete="new-password" /></label>
          <p class="hint">{{ 'datasources.readOnlyUser' | translate }}</p>
        }
        @case ('influxdb') {
          <p class="hint">{{ 'datasources.influxHint' | translate }}</p>
          <label>{{ 'datasources.promUrl' | translate }}
            <input formControlName="url" type="url" autocomplete="off" spellcheck="false" [placeholder]="influxVersion() === '3' ? 'http://influxdb:8181' : 'http://influxdb:8086'" [attr.aria-required]="true" /></label>
          <p class="hint">{{ 'datasources.influxLanHint' | translate }}</p>
          <label>{{ 'datasources.influxVersion' | translate }}
            <select formControlName="influxVersion">
              @for (ver of influxVersions; track ver) { <option [value]="ver">{{ 'datasources.influxVersions.v' + ver | translate }}</option> }
            </select></label>
          <label>{{ (influxVersion() === '2' ? 'datasources.influxBucket' : 'datasources.database') | translate }}
            <input formControlName="database" autocomplete="off" spellcheck="false" [attr.aria-required]="true" /></label>
          @if (influxVersion() === '3') {
            <label>{{ 'datasources.influxLanguage' | translate }}
              <select formControlName="influxLanguage">
                <option value="sql">SQL</option>
                <option value="influxql">InfluxQL</option>
              </select></label>
          }
          <label>{{ 'datasources.auth' | translate }}
            <select formControlName="authType">
              @for (a of influxAuthTypes; track a) { <option [value]="a">{{ 'datasources.authType.' + a | translate }}</option> }
            </select></label>
          @if (authType() === 'basic') {
            <label>{{ 'datasources.authUser' | translate }}
              <input formControlName="authUser" autocomplete="off" /></label>
          }
          @if (authType() === 'basic' || authType() === 'token') {
            <label>{{ 'datasources.authSecret' | translate }}
              <input formControlName="authSecret" type="password" autocomplete="new-password" /></label>
            <p class="hint">{{ 'datasources.authSecretHint' | translate }}</p>
          }
        }
        @case ('uptime') {
          <p class="hint">{{ 'datasources.uptimeHint' | translate }}</p>
        }
        @case ('demo') {
          <p class="hint">{{ 'datasources.demoHint' | translate }}</p>
          <div class="pair">
            <label>{{ 'datasources.demoSeed' | translate }}
              <input formControlName="seed" type="number" inputmode="numeric" min="0" /></label>
            <label>{{ 'datasources.demoSeries' | translate }}
              <input formControlName="series" type="number" inputmode="numeric" min="1" max="10" /></label>
          </div>
        }
        @case ('mssql') {
          <p class="hint">{{ 'datasources.mssqlHint' | translate }}</p>
          <label>{{ 'datasources.host' | translate }}
            <input formControlName="host" autocomplete="off" spellcheck="false" [attr.aria-required]="true" /></label>
          <div class="pair">
            <label>{{ 'datasources.port' | translate }}
              <input formControlName="port" type="number" inputmode="numeric" /></label>
            <label>{{ 'datasources.mssqlInstance' | translate }}
              <input formControlName="instance" autocomplete="off" spellcheck="false" placeholder="SQLEXPRESS" aria-describedby="mssql-instance-hint" /></label>
          </div>
          <p class="hint" id="mssql-instance-hint">{{ 'datasources.mssqlInstanceHint' | translate }}</p>
          <label>{{ 'datasources.database' | translate }}
            <input formControlName="database" autocomplete="off" [attr.aria-required]="true" /></label>
          <label>{{ 'datasources.user' | translate }}
            <input formControlName="user" autocomplete="off" [attr.aria-required]="true" /></label>
          <label>{{ 'datasources.password' | translate }}
            <input formControlName="password" type="password" autocomplete="new-password" /></label>
          <label class="check"><input formControlName="encrypt" type="checkbox" /> {{ 'datasources.mssqlEncrypt' | translate }}</label>
          <label class="check"><input formControlName="trustServerCertificate" type="checkbox" /> {{ 'datasources.mssqlTrust' | translate }}</label>
        }
        @case ('json') {
          <label>{{ 'datasources.jsonData' | translate }}
            <textarea formControlName="data" rows="8" autocomplete="off" spellcheck="false" [attr.aria-required]="true" placeholder='[{ "department": "CSE", "students": 120 }]'></textarea></label>
          <p class="hint">{{ 'datasources.jsonHint' | translate }}</p>
          <label>{{ 'datasources.rowsPath' | translate }}
            <input formControlName="rowsPath" autocomplete="off" spellcheck="false" class="mono" placeholder="$.data.items" /></label>
          <p class="hint">{{ 'datasources.rowsPathHint' | translate }}</p>
        }
        @default {
          <p class="hint">{{ 'datasources.readOnlyUser' | translate }}</p>
          <label>{{ 'datasources.host' | translate }}
            <input formControlName="host" autocomplete="off" [attr.aria-required]="true" /></label>
          <label>{{ 'datasources.port' | translate }}
            <input formControlName="port" type="number" inputmode="numeric" /></label>
          <label>{{ 'datasources.database' | translate }}
            <input formControlName="database" autocomplete="off" [attr.aria-required]="true" /></label>
          <label>{{ 'datasources.user' | translate }}
            <input formControlName="user" autocomplete="off" [attr.aria-required]="true" /></label>
          <label>{{ 'datasources.password' | translate }}
            <input formControlName="password" type="password" autocomplete="new-password" /></label>
          <label class="check"><input formControlName="ssl" type="checkbox" /> {{ 'datasources.ssl' | translate }}</label>
        }
      }

      @if (progress() !== null) {
        <progress max="100" [value]="progress()" [attr.aria-label]="'datasources.uploading' | translate"></progress>
      }
      @if (error()) {
        <p class="err" role="alert">{{ error() }}</p>
      }
      <button type="submit" class="primary" [disabled]="busy()">{{ 'datasources.save' | translate }}</button>
    </form>
  `,
  styles: [`
    .card { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; max-width: 520px; padding: clamp(16px, 3vw, 26px); margin-bottom: 16px;
      background: var(--pvx-bg-card); border-radius: var(--pvx-radius-lg); box-shadow: var(--pvx-shadow-sm); }
    h2, h3 { font: 600 18px var(--pvx-font-brand); letter-spacing: -0.015em; }
    label { display: grid; gap: 6px; font-size: 13px; font-weight: 600; color: var(--pvx-text); }
    .check { display: flex; gap: 10px; align-items: center; font-weight: 500; }
    .check input { width: 18px; height: 18px; accent-color: var(--pvx-primary); }
    input:not([type='checkbox']):not([type='file']), select, textarea {
      width: 100%; min-height: 42px; padding: 0 12px; border: 1px solid var(--pvx-border-strong); border-radius: var(--pvx-radius);
      background: var(--pvx-bg-raised); color: var(--pvx-text); font: 400 14px var(--pvx-font-ui); max-width: 100%;
      box-shadow: inset 0 1px 1px rgba(12, 18, 32, 0.03); transition: border-color 140ms ease-out, box-shadow 140ms ease-out;
    }
    textarea { padding: 10px 12px; min-height: 96px; font-family: var(--pvx-font-code); font-size: 13px; }
    input:focus-visible, select:focus-visible, textarea:focus-visible { outline: none; border-color: var(--pvx-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--pvx-primary) 22%, transparent); }
    /* The file picker in the app's own style, not the browser's grey button. */
    input[type='file'] { font: 400 14px var(--pvx-font-ui); color: var(--pvx-text-muted); padding: 6px; border: 1px dashed var(--pvx-border-strong);
      border-radius: var(--pvx-radius); background: var(--pvx-bg-sunken); width: 100%; cursor: pointer; }
    input[type='file']::file-selector-button { margin-right: 12px; min-height: 34px; padding: 0 14px; border: 0; border-radius: calc(var(--pvx-radius) - 2px);
      background: var(--pvx-bg-raised); color: var(--pvx-text); font: 600 13px var(--pvx-font-ui); box-shadow: var(--pvx-shadow-sm); cursor: pointer; }
    .hint { color: var(--pvx-text-muted); font-size: 13px; font-weight: 400; line-height: 1.5; }
    .err { color: var(--pvx-danger); overflow-wrap: anywhere; font-size: 14px; }
    /* Source types as a segmented choice. */
    .kinds { display: flex; gap: 2px; flex-wrap: wrap; padding: 3px; border-radius: 12px; background: var(--pvx-bg-sunken); width: fit-content; max-width: 100%; }
    .kinds button { min-height: 34px; padding: 0 14px; border: 0; border-radius: 9px; background: transparent; color: var(--pvx-text-muted); font: 500 13.5px var(--pvx-font-ui); box-shadow: none; }
    .kinds button:hover { color: var(--pvx-text); }
    .kinds button[aria-pressed='true'] { background: var(--pvx-bg-card); color: var(--pvx-text); font-weight: 600; box-shadow: var(--pvx-shadow-sm); }
    button { min-height: 42px; padding: 0 16px; border: 1px solid var(--pvx-border-strong); border-radius: var(--pvx-radius); background: var(--pvx-bg-raised);
      color: var(--pvx-text); font: 600 14px var(--pvx-font-ui); cursor: pointer; transition: transform 120ms ease-out; }
    button:active:not(:disabled) { transform: scale(.97); }
    .primary { background: var(--pvx-primary); color: var(--pvx-on-primary); border-color: transparent;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 1px 2px rgba(12, 18, 32, 0.15); }
    button:disabled { opacity: 0.6; cursor: wait; }
    progress { width: 100%; accent-color: var(--pvx-primary); }
    .pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 2fr); gap: 12px; }
    @media (max-width: 520px) { .pair { grid-template-columns: minmax(0, 1fr); } }
    .mono, textarea { font-family: var(--pvx-font-code); }
    .choice { display: grid; gap: 8px; border: 0; padding: 0; margin: 0; }
    .choice legend { font-size: 13px; font-weight: 600; margin-bottom: 6px; }
    .check input[type='radio'] { width: 18px; height: 18px; accent-color: var(--pvx-primary); }
  `],
})
export class SourceFormComponent implements OnInit {
  /** Opens on this source type, e.g. from the first-run wizard. */
  readonly initial = input<string | null>(null);

  ngOnInit() {
    const k = this.initial();
    if (k && (KINDS as readonly string[]).includes(k)) this.choose(k as Kind);
  }

  private readonly http = inject(HttpClient);
  private readonly i18n = inject(TranslateService);
  private readonly fb = inject(NonNullableFormBuilder);

  readonly saved = output<void>();
  readonly kinds = KINDS;
  readonly syncChoices = SYNC_CHOICES;
  readonly accept = ACCEPT;
  readonly authTypes = ['none', 'bearer', 'basic', 'apikey'] as const;
  readonly pageTypes = ['none', 'page', 'offset', 'cursor'] as const;
  readonly promAuthTypes = ['none', 'basic', 'bearer'] as const;
  readonly influxAuthTypes = ['none', 'token', 'basic'] as const;
  readonly influxVersions = ['1', '2', '3'] as const;

  readonly kind = signal<Kind>('excel');
  readonly busy = signal(false);
  readonly progress = signal<number | null>(null);
  readonly error = signal('');
  private file: File | null = null;
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');

  readonly form = this.fb.group({
    name: [''],
    link: [''],
    serviceAccount: [''],
    syncMinutes: [0],
    host: [''],
    port: [3306 as number | null],
    database: [''],
    user: [''],
    password: [''],
    ssl: [false],
    instance: [''],
    encrypt: [true],
    trustServerCertificate: [false],
    seed: [1 as number | null],
    series: [3 as number | null],
    sqliteMode: ['upload' as 'upload' | 'path'],
    path: [''],
    url: [''],
    method: ['GET' as 'GET' | 'POST'],
    headers: [''],
    body: [''],
    rowsPath: [''],
    authType: ['none' as (typeof this.authTypes)[number] | 'token'],
    authUser: [''],
    authSecret: [''],
    keyName: ['X-API-Key'],
    keyIn: ['header' as 'header' | 'query'],
    pageType: ['none' as (typeof this.pageTypes)[number]],
    pageParam: [''],
    sizeParam: [''],
    pageSize: [100 as number | null],
    maxPages: [10 as number | null],
    cursorPath: [''],
    data: [''],
    influxVersion: ['2' as '1' | '2' | '3'],
    influxLanguage: ['sql' as 'sql' | 'influxql'],
  });

  // Signals of the choices that show or hide fields, so the template reads no form state directly.
  private readonly values = signal(this.form.getRawValue());
  readonly sqliteMode = computed(() => this.values().sqliteMode);
  readonly method = computed(() => this.values().method);
  readonly authType = computed(() => this.values().authType);
  readonly pageType = computed(() => this.values().pageType);
  readonly influxVersion = computed(() => this.values().influxVersion);

  constructor() {
    this.form.valueChanges.subscribe(() => this.values.set(this.form.getRawValue()));
    this.choose('excel');
  }

  private needsFile(): UploadKind | null {
    const k = this.kind();
    if (k === 'excel' || k === 'csv') return k;
    return k === 'sqlite' && this.sqliteMode() === 'upload' ? 'sqlite' : null;
  }

  choose(k: Kind) {
    this.kind.set(k);
    this.error.set('');
    this.file = null;
    this.form.controls.password.reset();
    this.form.controls.serviceAccount.reset();
    this.form.controls.authSecret.reset();
    if (k === 'mysql' || k === 'postgres' || k === 'mssql') this.form.controls.port.setValue(k === 'mysql' ? 3306 : k === 'mssql' ? 1433 : 5432);
    if (k === 'influxdb') this.form.controls.authType.setValue('token');
    else if (this.form.controls.authType.value === 'token') this.form.controls.authType.setValue('none');
    for (const [key, ctl] of Object.entries(this.form.controls)) {
      // Replace, not add: rules left from another source type must never block this one.
      ctl.setValidators(REQUIRED[k].includes(key) ? Validators.required : null);
      ctl.updateValueAndValidity({ emitEvent: false });
    }
  }

  pick(ev: Event, kind: UploadKind) {
    const f = (ev.target as HTMLInputElement).files?.[0] ?? null;
    const problem = f ? fileProblem(f, kind) : null;
    this.file = problem ? null : f;
    this.error.set(problem ? this.i18n.instant(problem) : '');
    if (problem) (ev.target as HTMLInputElement).value = '';
  }

  /** The config sent for a source that is not an upload. Null when a field cannot be read. */
  private config(k: Kind, v: ReturnType<typeof this.form.getRawValue>): Record<string, unknown> | null {
    switch (k) {
      case 'gsheet':
        return {
          link: v.link.trim(),
          ...(v.serviceAccount.trim() && { serviceAccount: v.serviceAccount.trim() }),
          ...(v.syncMinutes > 0 && { syncMinutes: v.syncMinutes }),
        };
      case 'sqlite':
        return { path: v.path.trim() };
      case 'json':
        return { data: v.data, rowsPath: v.rowsPath.trim() };
      case 'prometheus':
        return {
          url: v.url.trim(),
          auth: { type: v.authType === 'apikey' ? 'none' : v.authType, username: v.authUser },
          ...((v.authType === 'basic' || v.authType === 'bearer') && { authSecret: v.authSecret }),
        };
      case 'uptime':
        return {};
      case 'clickhouse':
        return { url: v.url.trim(), database: v.database.trim(), user: v.user.trim(), ...(v.password && { password: v.password }) };
      case 'influxdb': {
        const type = v.authType === 'token' || v.authType === 'basic' ? v.authType : 'none';
        return {
          url: v.url.trim(),
          version: v.influxVersion,
          database: v.database.trim(),
          language: v.influxLanguage,
          auth: { type, username: v.authUser },
          ...(type !== 'none' && { authSecret: v.authSecret }),
        };
      }
      case 'demo':
        return { seed: v.seed ?? 1, series: v.series ?? 3 };
      case 'mssql':
        return {
          host: v.host.trim(),
          ...(v.instance.trim() ? { instance: v.instance.trim() } : { port: v.port ?? undefined }),
          database: v.database.trim(),
          user: v.user.trim(),
          password: v.password,
          encrypt: v.encrypt,
          trustServerCertificate: v.trustServerCertificate,
        };
      case 'rest': {
        const headers = parseHeaders(v.headers);
        if (!headers) return null;
        return {
          url: v.url.trim(),
          method: v.method,
          headers,
          ...(v.method === 'POST' && v.body.trim() && { body: v.body.trim() }),
          rowsPath: v.rowsPath.trim(),
          auth: { type: v.authType, username: v.authUser, keyName: v.keyName.trim(), keyIn: v.keyIn },
          ...(v.authType !== 'none' && { authSecret: v.authSecret }),
          pagination: {
            type: v.pageType,
            param: v.pageParam.trim(),
            sizeParam: v.sizeParam.trim(),
            size: v.pageSize ?? undefined,
            maxPages: v.maxPages ?? undefined,
            cursorPath: v.cursorPath.trim(),
          },
        };
      }
      default:
        return { host: v.host, port: v.port ?? undefined, database: v.database, user: v.user, password: v.password, ssl: v.ssl };
    }
  }

  submit() {
    this.error.set('');
    const k = this.kind();
    const upload = this.needsFile();
    if (this.form.invalid || (upload && !this.file)) {
      this.form.markAllAsTouched();
      this.error.set(this.i18n.instant(upload && !this.file ? 'datasources.errNoFile' : 'datasources.errRequired'));
      return;
    }
    const v = this.form.getRawValue();
    let request;
    if (upload) {
      const body = new FormData();
      body.append('name', v.name);
      body.append('file', this.file as File);
      this.progress.set(0);
      request = sendForm(this.http, '/api/datasources/upload', body, (p) => this.progress.set(p));
    } else {
      const config = this.config(k, v);
      if (!config) return this.error.set(this.i18n.instant('datasources.errHeaders'));
      request = this.http.post('/api/datasources', { name: v.name, type: k, config });
    }
    this.busy.set(true);
    request.subscribe({
      next: () => {
        this.busy.set(false);
        this.progress.set(null);
        this.file = null;
        const input = this.fileInput();
        if (input) input.nativeElement.value = '';
        this.form.reset(); // clears passwords, keys and pasted data too
        this.choose(k);
        this.saved.emit();
      },
      error: (err) => {
        this.busy.set(false);
        this.progress.set(null);
        this.error.set(serverMessage(err) ?? this.i18n.instant('datasources.errSave'));
      },
    });
  }
}
