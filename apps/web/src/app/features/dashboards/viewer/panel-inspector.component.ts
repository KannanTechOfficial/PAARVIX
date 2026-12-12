/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { DashboardPanel, FilterValues, PanelInspectResult } from '@paarvix/shared';
import { DashboardsApiService } from '../../../core/services/dashboards-api.service';
import { errorText } from '../../../core/services/admin-api.service';
import { download, fileName, toCsv } from '../../../core/export/export';
import { formatCell } from '../../../core/charts/format';
import { IconComponent } from '../../../core/ui/icon.component';

type Tab = 'query' | 'data' | 'json';
/** The data table shows this many rows; the downloads hold everything the server sent. */
const TABLE_ROWS = 200;

/**
 * The query inspector: a side drawer showing what a panel ran. Each query as sent (with filters and
 * the time range filled in), how long it took, how many rows came back, the rows themselves, and the
 * whole response as JSON. Only offered to people who may run queries; the server checks that again.
 */
@Component({
  selector: 'pvx-panel-inspector',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, IconComponent],
  host: { '(document:keydown.escape)': 'close.emit()' },
  template: `
    <div class="backdrop" (click)="close.emit()" aria-hidden="true"></div>
    <aside class="drawer" role="dialog" aria-modal="true" [attr.aria-label]="'pq.inspect.title' | translate: { title: panel().title }" tabindex="-1" #drawer>
      <header>
        <h2>{{ 'pq.inspect.title' | translate: { title: panel().title || ('dashboards.untitledPanel' | translate) } }}</h2>
        <button type="button" class="pvx-btn icon-only" (click)="close.emit()" [attr.aria-label]="'pq.close' | translate"><pvx-icon name="close" [size]="16" /></button>
      </header>
      <div class="tabs" role="tablist">
        @for (t of tabs; track t) {
          <button type="button" role="tab" [attr.aria-selected]="tab() === t" [class.on]="tab() === t" (click)="tab.set(t)">{{ 'pq.inspect.tab_' + t | translate }}</button>
        }
      </div>
      <div class="body" role="tabpanel">
        @if (loading()) { <p class="muted" role="status">{{ 'common.loading' | translate }}</p> }
        @if (error()) { <p class="err" role="alert">{{ error() }}</p> }
        @if (result(); as r) {
          @if (r.error) { <p class="err" role="alert">{{ r.error }}</p> }
          @switch (tab()) {
            @case ('query') {
              <p class="muted small">{{ 'pq.inspect.summary' | translate: { ms: r.durationMs, from: when(r.time.from), to: when(r.time.to) } }}</p>
              @for (s of r.steps; track s.refId) {
                <section class="step">
                  <h3><span class="ref">{{ s.refId }}</span> {{ s.name || ('pq.kind_' + s.kind | translate) }}
                    @if (s.datasource) { <span class="muted">· {{ s.datasource }}</span> }</h3>
                  <dl>
                    <div><dt>{{ 'pq.inspect.time' | translate }}</dt><dd>{{ s.durationMs }} ms</dd></div>
                    <div><dt>{{ 'pq.inspect.rows' | translate }}</dt><dd>{{ s.rowCount }}@if (s.truncated) { · {{ 'pq.inspect.truncated' | translate }} }</dd></div>
                    @if (s.cached !== undefined) { <div><dt>{{ 'pq.inspect.cached' | translate }}</dt><dd>{{ (s.cached ? 'pq.yes' : 'pq.no') | translate }}</dd></div> }
                    @if (s.hidden) { <div><dt>{{ 'pq.hide' | translate }}</dt><dd>{{ 'pq.yes' | translate }}</dd></div> }
                  </dl>
                  @if (s.error) { <p class="err">{{ s.error }}</p> }
                  @if (s.restricted) { <p class="muted small">{{ 'pq.inspect.restricted' | translate }}</p> }
                  @if (s.compiled) { <pre class="code" tabindex="0">{{ s.compiled }}</pre> }
                  @if (s.params?.length) { <p class="small">{{ 'pq.inspect.params' | translate }} <code>{{ json(s.params) }}</code></p> }
                </section>
              }
            }
            @case ('data') {
              <label class="pvx-field"><span>{{ 'pq.inspect.which' | translate }}</span>
                <select class="pvx-select" [value]="which()" (change)="which.set($any($event.target).value)">
                  <option value="">{{ 'pq.inspect.merged' | translate }}</option>
                  @for (s of r.steps; track s.refId) { <option [value]="s.refId">{{ s.refId }}</option> }
                </select></label>
              @if (frame(); as f) {
                <p class="muted small">{{ 'pq.inspect.showing' | translate: { shown: f.rows.length > tableRows ? tableRows : f.rows.length, total: f.rows.length } }}</p>
                <div class="table-scroll" tabindex="0" role="region" [attr.aria-label]="'pq.inspect.tab_data' | translate">
                  <table>
                    <thead><tr>@for (c of f.fields; track c) { <th scope="col">{{ c }}</th> }</tr></thead>
                    <tbody>@for (row of f.rows.slice(0, tableRows); track $index) { <tr>@for (c of f.fields; track c) { <td>{{ cell(row[c]) }}</td> }</tr> }</tbody>
                  </table>
                </div>
              }
            }
            @case ('json') { <pre class="code json" tabindex="0">{{ json(r) }}</pre> }
          }
          <div class="actions">
            <button type="button" class="pvx-btn" (click)="downloadJson()">{{ 'pq.inspect.downloadJson' | translate }}</button>
            @if (frame()) { <button type="button" class="pvx-btn" (click)="downloadCsv()">{{ 'pq.inspect.downloadCsv' | translate }}</button> }
          </div>
        }
      </div>
    </aside>
  `,
  styles: [`
    :host { position: fixed; inset: 0; z-index: 60; display: block; }
    .backdrop { position: absolute; inset: 0; background: rgb(15 23 42 / 0.45); }
    .drawer { position: absolute; top: 0; right: 0; bottom: 0; width: min(720px, 100vw); background: var(--pvx-surface, #fff); color: var(--pvx-text, #0f172a);
      display: flex; flex-direction: column; box-shadow: -8px 0 24px rgb(0 0 0 / 0.2); outline: none; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--pvx-border, #e2e8f0); }
    h2 { font-size: 1rem; margin: 0; }
    .tabs { display: flex; gap: 4px; padding: 8px 16px 0; border-bottom: 1px solid var(--pvx-border, #e2e8f0); }
    .tabs button { background: none; border: 0; padding: 8px 12px; border-bottom: 2px solid transparent; cursor: pointer; color: inherit; font: inherit; }
    .tabs button.on { border-bottom-color: var(--pvx-primary, #1e3a8a); font-weight: 600; }
    .body { flex: 1; overflow: auto; padding: 12px 16px; }
    .step { border: 1px solid var(--pvx-border, #e2e8f0); border-radius: 8px; padding: 8px 12px; margin-bottom: 12px; }
    .step h3 { font-size: 0.95rem; margin: 0 0 4px; }
    .ref { display: inline-block; min-width: 1.6em; text-align: center; border-radius: 4px; background: var(--pvx-primary, #1e3a8a); color: #fff; font-family: 'JetBrains Mono', monospace; }
    dl { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 4px 0; }
    dl div { display: flex; gap: 4px; } dt { font-weight: 600; } dd { margin: 0; }
    .code { font-family: 'JetBrains Mono', monospace; font-size: 0.8rem; white-space: pre-wrap; word-break: break-word; background: var(--pvx-surface-2, #f1f5f9); padding: 8px; border-radius: 6px; max-height: 320px; overflow: auto; }
    .json { max-height: none; }
    .err { color: var(--pvx-danger, #b91c1c); }
    .muted { opacity: 0.75; } .small { font-size: 0.85rem; }
    .table-scroll { overflow: auto; max-height: 60vh; }
    table { border-collapse: collapse; font-size: 0.8rem; } th, td { border-bottom: 1px solid var(--pvx-border, #e2e8f0); padding: 4px 8px; text-align: left; white-space: nowrap; }
    .actions { display: flex; gap: 8px; margin-top: 12px; }
  `],
})
export class PanelInspectorComponent implements OnInit {
  readonly dashboardId = input.required<string>();
  readonly panel = input.required<DashboardPanel>();
  readonly filters = input<FilterValues>({});
  readonly close = output<void>();

  private readonly api = inject(DashboardsApiService);
  private readonly drawer = viewChild<ElementRef<HTMLElement>>('drawer');
  readonly tabs: Tab[] = ['query', 'data', 'json'];
  readonly tableRows = TABLE_ROWS;
  readonly tab = signal<Tab>('query');
  readonly which = signal('');
  readonly loading = signal(true);
  readonly error = signal('');
  readonly result = signal<PanelInspectResult | null>(null);

  /** The result shown on the data tab: the merged one, or one query or expression. */
  readonly frame = computed(() => {
    const r = this.result();
    if (!r) return null;
    const id = this.which();
    if (!id) return r.merged;
    const s = r.steps.find((x) => x.refId === id);
    return s ? { fields: s.fields, rows: s.rows } : null;
  });

  ngOnInit() {
    queueMicrotask(() => this.drawer()?.nativeElement.focus());
    this.api.inspectPanel(this.dashboardId(), this.panel().id, this.filters()).subscribe({
      next: (r) => { this.result.set(r); this.loading.set(false); },
      error: (e) => { this.error.set(errorText(e)); this.loading.set(false); },
    });
  }

  json(v: unknown) { return JSON.stringify(v, null, 2); }
  cell(v: unknown) { return formatCell(v); }
  when(ms: number) { return new Date(ms).toLocaleString('en-IN'); }

  downloadJson() {
    const r = this.result();
    if (r) download(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }), fileName(`${this.panel().title || 'panel'} inspect`, 'json'));
  }

  downloadCsv() {
    const f = this.frame();
    if (f) download(toCsv(f), fileName(`${this.panel().title || 'panel'} ${this.which() || 'data'}`, 'csv'));
  }
}
