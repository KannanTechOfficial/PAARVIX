/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
  type DashboardPanel, EXPRESSION_TYPES, type ExpressionType, MAX_PANEL_EXPRESSIONS, MAX_PANEL_QUERIES, PANEL_MERGE_MODES, type PanelExpression,
  type PanelMerge, type PanelQuery, type PanelQueryOptions, REDUCE_FNS, RESAMPLE_FILLS, THRESHOLD_OPS, expressionProblem, nextRefId, panelQueriesOf,
} from '@paarvix/shared';
import type { SavedQuery, SourceItem } from '../queries/queries-api.service';

/**
 * A panel's queries (A, B, ...), expressions, how results merge, and its query options.
 * Emits a patch for the panel; the server checks everything again on save.
 */
@Component({
  selector: 'pvx-panel-queries-editor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TranslatePipe, RouterLink],
  template: `
    <fieldset class="pq">
      <legend>{{ 'pq.queries' | translate }}</legend>
      @for (q of queries(); track q.refId; let i = $index) {
        <div class="item" role="group" [attr.aria-label]="'pq.queryLabel' | translate: { ref: q.refId }">
          <div class="row">
            <span class="ref" aria-hidden="true">{{ q.refId }}</span>
            <label class="pvx-field grow"><span class="pvx-sr-only">{{ 'pq.source' | translate }}</span>
              <select class="pvx-select" [ngModel]="q.inline ? 'inline' : 'saved'" (ngModelChange)="setSource(i, $event)" [attr.aria-label]="'pq.source' | translate">
                <option value="saved">{{ 'pq.saved' | translate }}</option>
                @if (canWriteInline() || q.inline) { <option value="inline">{{ 'pq.inline' | translate }}</option> }
              </select></label>
            <label class="pvx-check"><input type="checkbox" [ngModel]="!!q.hide" (ngModelChange)="setQuery(i, { hide: $event || undefined })" />{{ 'pq.hide' | translate }}</label>
            @if (queries().length > 1) {
              <button type="button" class="pvx-btn small" (click)="removeQuery(i)" [attr.aria-label]="'pq.removeQuery' | translate: { ref: q.refId }">×</button>
            }
          </div>
          @if (!q.inline) {
            <label class="pvx-field"><span>{{ 'dashboards.query' | translate }}</span>
              <select class="pvx-select" [ngModel]="q.queryId" (ngModelChange)="setQuery(i, { queryId: $event })">
                @for (s of savedQueries(); track s.id) { <option [value]="s.id">{{ s.name }} · {{ s.datasource.name }}</option> }
              </select>
              @if (!savedQueries().length) { <small><a routerLink="/queries">{{ 'dashboards.makeQuery' | translate }}</a></small> }
            </label>
          } @else {
            <div class="pair">
              <label class="pvx-field"><span>{{ 'pq.datasource' | translate }}</span>
                <select class="pvx-select" [ngModel]="q.inline.datasourceId" (ngModelChange)="setInline(i, { datasourceId: $event })">
                  @for (s of sources(); track s.id) { <option [value]="s.id">{{ s.name }}</option> }
                </select></label>
              <label class="pvx-field"><span>{{ 'pq.language' | translate }}</span>
                <select class="pvx-select" [ngModel]="q.inline.kind" (ngModelChange)="setInline(i, { kind: $event, spec: $event === 'promql' ? { mode: 'range' } : undefined })">
                  <option value="sql">SQL</option><option value="promql">PromQL</option>
                </select></label>
            </div>
            <label class="pvx-field"><span>{{ (q.inline.kind === 'promql' ? 'pq.promText' : 'pq.sqlText') | translate }}</span>
              <textarea class="pvx-input mono" rows="4" maxlength="100000" spellcheck="false" [ngModel]="q.inline.sql" (ngModelChange)="setInline(i, { sql: $event })"></textarea>
              <small>{{ 'pq.inlineHint' | translate }}</small></label>
          }
        </div>
      }
      @if (queries().length < maxQueries) {
        <button type="button" class="pvx-btn" (click)="addQuery()">{{ 'pq.addQuery' | translate }}</button>
      }
    </fieldset>

    <fieldset class="pq">
      <legend>{{ 'pq.expressions' | translate }}</legend>
      <p class="hint">{{ 'pq.expressionsHint' | translate }}</p>
      @for (e of expressions(); track e.refId; let i = $index) {
        <div class="item" role="group" [attr.aria-label]="'pq.queryLabel' | translate: { ref: e.refId }">
          <div class="row">
            <span class="ref" aria-hidden="true">{{ e.refId }}</span>
            <label class="pvx-field grow"><span class="pvx-sr-only">{{ 'pq.exprType' | translate }}</span>
              <select class="pvx-select" [ngModel]="e.type" (ngModelChange)="setType(i, $event)" [attr.aria-label]="'pq.exprType' | translate">
                @for (t of exprTypes; track t) { <option [value]="t">{{ 'pq.type_' + t | translate }}</option> }
              </select></label>
            <label class="pvx-check"><input type="checkbox" [ngModel]="!!e.hide" (ngModelChange)="setExpr(i, { hide: $event || undefined })" />{{ 'pq.hide' | translate }}</label>
            <button type="button" class="pvx-btn small" (click)="removeExpr(i)" [attr.aria-label]="'pq.removeQuery' | translate: { ref: e.refId }">×</button>
          </div>
          @if (e.type === 'math') {
            <label class="pvx-field"><span>{{ 'pq.formula' | translate }}</span>
              <input class="pvx-input mono" [ngModel]="e.expression" (ngModelChange)="setExpr(i, { expression: $event })" maxlength="500" placeholder="$A / $B * 100" spellcheck="false" />
              <small>{{ 'pq.formulaHint' | translate }}</small></label>
          } @else {
            <div class="pair">
              <label class="pvx-field"><span>{{ 'pq.input' | translate }}</span>
                <select class="pvx-select" [ngModel]="e.input" (ngModelChange)="setExpr(i, { input: $event })">
                  @for (r of namesBefore(i); track r) { <option [value]="r">{{ r }}</option> }
                </select></label>
              @if (e.type === 'reduce' || e.type === 'resample') {
                <label class="pvx-field"><span>{{ 'pq.reducer' | translate }}</span>
                  <select class="pvx-select" [ngModel]="e.reducer ?? (e.type === 'reduce' ? 'last' : 'mean')" (ngModelChange)="setExpr(i, { reducer: $event })">
                    @for (r of reducers; track r) { <option [value]="r">{{ 'pq.reduce_' + r | translate }}</option> }
                  </select></label>
              }
            </div>
            @if (e.type === 'resample') {
              <div class="pair">
                <label class="pvx-field"><span>{{ 'pq.interval' | translate }}</span>
                  <input class="pvx-input" [ngModel]="e.interval" (ngModelChange)="setExpr(i, { interval: $event || undefined })" maxlength="6" placeholder="5m" /></label>
                <label class="pvx-field"><span>{{ 'pq.fill' | translate }}</span>
                  <select class="pvx-select" [ngModel]="e.fill ?? 'null'" (ngModelChange)="setExpr(i, { fill: $event })">
                    @for (f of fills; track f) { <option [value]="f">{{ 'pq.fill_' + f | translate }}</option> }
                  </select></label>
              </div>
            }
            @if (e.type === 'threshold') {
              <div class="pair">
                <label class="pvx-field"><span>{{ 'pq.test' | translate }}</span>
                  <select class="pvx-select" [ngModel]="e.op ?? 'gt'" (ngModelChange)="setExpr(i, { op: $event })">
                    @for (o of ops; track o) { <option [value]="o">{{ 'pq.op_' + o | translate }}</option> }
                  </select></label>
                <label class="pvx-field"><span>{{ 'pq.value' | translate }}</span>
                  <input class="pvx-input" type="number" [ngModel]="e.value" (ngModelChange)="setExpr(i, { value: num($event) })" /></label>
                @if (e.op === 'between' || e.op === 'outside') {
                  <label class="pvx-field"><span>{{ 'pq.value2' | translate }}</span>
                    <input class="pvx-input" type="number" [ngModel]="e.value2" (ngModelChange)="setExpr(i, { value2: num($event) })" /></label>
                }
              </div>
            }
          }
          @if (problems()[i]; as p) { <p class="hint warn" role="alert">{{ p }}</p> }
        </div>
      }
      @if (expressions().length < maxExpressions) {
        <button type="button" class="pvx-btn" (click)="addExpr()">{{ 'pq.addExpression' | translate }}</button>
      }
    </fieldset>

    @if (shownCount() > 1) {
      <fieldset class="pq">
        <legend>{{ 'pq.merge' | translate }}</legend>
        <div class="pair">
          <label class="pvx-field"><span>{{ 'pq.mergeMode' | translate }}</span>
            <select class="pvx-select" [ngModel]="panel().merge?.mode ?? 'auto'" (ngModelChange)="setMerge({ mode: $event })">
              @for (m of mergeModes; track m) { <option [value]="m">{{ 'pq.merge_' + m | translate }}</option> }
            </select></label>
          @if (panel().merge?.mode === 'join' || panel().merge?.mode === 'auto' || !panel().merge) {
            <label class="pvx-field"><span>{{ 'pq.joinOn' | translate }}</span>
              <input class="pvx-input" [ngModel]="panel().merge?.on" (ngModelChange)="setMerge({ on: $event || undefined })" maxlength="100" [placeholder]="'dashboards.auto' | translate" /></label>
          }
        </div>
        <small class="hint">{{ 'pq.mergeHint' | translate }}</small>
      </fieldset>
    }

    <fieldset class="pq">
      <legend>{{ 'pq.options' | translate }}</legend>
      <div class="pair">
        <label class="pvx-field"><span>{{ 'pq.maxDataPoints' | translate }}</span>
          <input class="pvx-input" type="number" min="2" max="10000" step="1" [ngModel]="opts().maxDataPoints" (ngModelChange)="setOpts({ maxDataPoints: int($event) })" [placeholder]="'dashboards.auto' | translate" /></label>
        <label class="pvx-field"><span>{{ 'pq.minInterval' | translate }}</span>
          <input class="pvx-input" [ngModel]="opts().minInterval" (ngModelChange)="setOpts({ minInterval: dur($event) })" maxlength="6" placeholder="1m" /></label>
      </div>
      <div class="pair">
        <label class="pvx-field"><span>{{ 'pq.timeFrom' | translate }}</span>
          <input class="pvx-input" [ngModel]="opts().timeFrom" (ngModelChange)="setOpts({ timeFrom: dur($event) })" maxlength="6" placeholder="24h" /></label>
        <label class="pvx-field"><span>{{ 'pq.timeShift' | translate }}</span>
          <input class="pvx-input" [ngModel]="opts().timeShift" (ngModelChange)="setOpts({ timeShift: dur($event) })" maxlength="6" placeholder="1d" /></label>
      </div>
      <small class="hint">{{ 'pq.optionsHint' | translate }}</small>
      @if (badDurations()) { <p class="hint warn" role="alert">{{ 'pq.badDuration' | translate }}</p> }
    </fieldset>
  `,
  styles: [`
    .pq { border: 1px solid var(--pvx-border, #e2e8f0); border-radius: 8px; padding: 8px 12px; margin: 0 0 12px; }
    .pq legend { font-weight: 600; padding: 0 4px; }
    .item { border-bottom: 1px dashed var(--pvx-border, #e2e8f0); padding: 6px 0; }
    .row { display: flex; align-items: center; gap: 8px; }
    .grow { flex: 1; margin: 0; }
    .ref { display: inline-block; min-width: 1.8em; text-align: center; border-radius: 4px; background: var(--pvx-primary, #1e3a8a); color: #fff; font-family: 'JetBrains Mono', monospace; }
    .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; }
    .mono { font-family: 'JetBrains Mono', monospace; }
    .hint { font-size: 0.8rem; opacity: 0.8; }
    .warn { color: var(--pvx-danger, #b91c1c); opacity: 1; }
  `],
})
export class PanelQueriesEditorComponent {
  readonly panel = input.required<DashboardPanel>();
  readonly savedQueries = input<SavedQuery[]>([]);
  readonly sources = input<SourceItem[]>([]);
  /** Writing a query inside a panel needs the right to run queries. */
  readonly canWriteInline = input(false);
  readonly patch = output<Partial<DashboardPanel>>();

  readonly maxQueries = MAX_PANEL_QUERIES;
  readonly maxExpressions = MAX_PANEL_EXPRESSIONS;
  readonly exprTypes = EXPRESSION_TYPES;
  readonly reducers = REDUCE_FNS;
  readonly fills = RESAMPLE_FILLS;
  readonly ops = THRESHOLD_OPS;
  readonly mergeModes = PANEL_MERGE_MODES;

  readonly queries = computed(() => panelQueriesOf(this.panel()));
  readonly expressions = computed(() => this.panel().expressions ?? []);
  readonly opts = computed<PanelQueryOptions>(() => this.panel().queryOptions ?? {});
  readonly shownCount = computed(() => this.queries().filter((q) => !q.hide).length + this.expressions().filter((e) => !e.hide).length);
  /** What is wrong with each expression, checked as the server will. */
  readonly problems = computed(() => {
    const known = new Set(this.queries().map((q) => q.refId));
    return this.expressions().map((e) => {
      const p = expressionProblem(e, known);
      known.add(e.refId);
      return p;
    });
  });

  private allNames() {
    return [...this.queries().map((q) => q.refId), ...this.expressions().map((e) => e.refId)];
  }

  namesBefore(i: number) {
    return [...this.queries().map((q) => q.refId), ...this.expressions().slice(0, i).map((e) => e.refId)];
  }

  private emitQueries(queries: PanelQuery[]) {
    this.patch.emit({ queries, queryId: queries.find((q) => q.queryId)?.queryId });
  }

  setQuery(i: number, change: Partial<PanelQuery>) {
    this.emitQueries(this.queries().map((q, j) => (j === i ? { ...q, ...change } : q)));
  }

  setSource(i: number, source: 'saved' | 'inline') {
    const q = this.queries()[i];
    const next: PanelQuery = source === 'saved'
      ? { refId: q.refId, queryId: this.savedQueries()[0]?.id, hide: q.hide }
      : { refId: q.refId, inline: { datasourceId: this.sources()[0]?.id ?? '', kind: 'sql', sql: '' }, hide: q.hide };
    this.emitQueries(this.queries().map((x, j) => (j === i ? next : x)));
  }

  setInline(i: number, change: Partial<NonNullable<PanelQuery['inline']>>) {
    const q = this.queries()[i];
    if (q.inline) this.setQuery(i, { inline: { ...q.inline, ...change } });
  }

  addQuery() {
    this.emitQueries([...this.queries(), { refId: nextRefId(this.allNames()), queryId: this.savedQueries()[0]?.id }]);
  }

  removeQuery(i: number) {
    this.emitQueries(this.queries().filter((_, j) => j !== i));
  }

  private emitExprs(expressions: PanelExpression[]) {
    this.patch.emit({ expressions: expressions.length ? expressions : undefined });
  }

  setExpr(i: number, change: Partial<PanelExpression>) {
    this.emitExprs(this.expressions().map((e, j) => (j === i ? { ...e, ...change } : e)));
  }

  setType(i: number, type: ExpressionType) {
    const e = this.expressions()[i];
    const first = this.namesBefore(i)[0];
    const base: PanelExpression = { refId: e.refId, type, hide: e.hide };
    if (type === 'math') base.expression = e.expression ?? '';
    else base.input = e.input ?? first;
    if (type === 'reduce') base.reducer = 'last';
    if (type === 'resample') { base.interval = '5m'; base.fill = 'null'; }
    if (type === 'threshold') { base.op = 'gt'; base.value = 0; }
    this.emitExprs(this.expressions().map((x, j) => (j === i ? base : x)));
  }

  addExpr() {
    const refs = this.queries().map((q) => `$${q.refId}`);
    this.emitExprs([...this.expressions(), { refId: nextRefId(this.allNames()), type: 'math', expression: refs.slice(0, 2).join(' + ') }]);
  }

  removeExpr(i: number) {
    this.emitExprs(this.expressions().filter((_, j) => j !== i));
  }

  setMerge(change: Partial<PanelMerge>) {
    const merge = { mode: 'auto' as const, ...this.panel().merge, ...change };
    this.patch.emit({ merge: merge.mode === 'auto' && !merge.on ? undefined : merge });
  }

  setOpts(change: Partial<PanelQueryOptions>) {
    const next = Object.fromEntries(Object.entries({ ...this.opts(), ...change }).filter(([, v]) => v !== undefined)) as PanelQueryOptions;
    this.patch.emit({ queryOptions: Object.keys(next).length ? next : undefined });
  }

  num(v: unknown): number | undefined {
    return v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v);
  }

  int(v: unknown): number | undefined {
    const n = this.num(v);
    return n === undefined ? undefined : Math.round(n);
  }

  /** A duration as typed; badDurations flags any that do not read like 30s, 5m, 24h or 7d (the server refuses them). */
  dur(v: unknown): string | undefined {
    return String(v ?? '').trim() || undefined;
  }

  readonly badDurations = computed(() => {
    const o = this.opts();
    return [o.minInterval, o.timeFrom, o.timeShift].some((d) => d !== undefined && !/^\d{1,4}[smhd]$/.test(d));
  });
}
