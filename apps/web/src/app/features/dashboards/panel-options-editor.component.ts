/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { DashboardsApiService, type FolderItem } from '../../core/services/dashboards-api.service';
import { folderRows } from './browse';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import {
  CELL_DISPLAYS, COLOUR_MODES, type DashboardFilter, type DataLink, FOOTER_CALCS, type PanelFieldConfig, type FieldOverride, LEGEND_VALUES,
  type LegendValue, MAPPING_KINDS, MAX_LINKS, MAX_MAPPINGS, MAX_OVERRIDES, OVERRIDE_MATCHES, type PanelViz, SPECIAL_VALUES, type TableColumn,
  type ValueMapping, isSafeLinkTemplate,
} from '@paarvix/shared';

/**
 * The deeper panel options, folded away under "More options" so a simple panel stays simple:
 * field settings and overrides, value mappings, data links, legend and tooltip, the newer panels'
 * own options, table columns and panel repeat. Emits a patch for PanelViz; the server checks it on save.
 */
@Component({
  selector: 'pvx-panel-options-editor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TranslatePipe, NgTemplateOutlet],
  template: `
    @let v = viz();
    @if (v.type === 'timeseries') {
      <fieldset>
        <legend>{{ 'panelx.ts.title' | translate }}</legend>
        <label class="pvx-field"><span>{{ 'panelx.ts.draw' | translate }}</span>
          <select class="pvx-select" [ngModel]="v.timeseries?.draw ?? 'line'" (ngModelChange)="ts({ draw: $event })">
            @for (o of ['line', 'bars', 'points']; track o) { <option [value]="o">{{ 'panelx.ts.draw_' + o | translate }}</option> }
          </select></label>
        <label class="pvx-field"><span>{{ 'panelx.ts.nulls' | translate }}</span>
          <select class="pvx-select" [ngModel]="v.timeseries?.nulls ?? 'gap'" (ngModelChange)="ts({ nulls: $event })">
            <option value="gap">{{ 'panelx.ts.nulls_gap' | translate }}</option><option value="connect">{{ 'panelx.ts.nulls_connect' | translate }}</option>
          </select></label>
        <label class="pvx-field"><span>{{ 'panelx.ts.thresholdStyle' | translate }}</span>
          <select class="pvx-select" [ngModel]="v.timeseries?.thresholdStyle ?? 'line'" (ngModelChange)="ts({ thresholdStyle: $event })">
            @for (o of ['off', 'line', 'band']; track o) { <option [value]="o">{{ 'panelx.ts.style_' + o | translate }}</option> }
          </select></label>
        <label class="pvx-field"><span>{{ 'panelx.ts.rightAxis' | translate }}</span>
          <input class="pvx-input" [ngModel]="(v.timeseries?.rightAxis ?? []).join(', ')" (ngModelChange)="ts({ rightAxis: splitList($event) })" maxlength="400" /></label>
        <label class="pvx-check"><input type="checkbox" [ngModel]="!!v.timeseries?.gradient" (ngModelChange)="ts({ gradient: $event || undefined })" />{{ 'panelx.ts.gradient' | translate }}</label>
        <label class="pvx-check"><input type="checkbox" [ngModel]="!!v.timeseries?.smooth" (ngModelChange)="ts({ smooth: $event || undefined })" />{{ 'panelx.ts.smooth' | translate }}</label>
      </fieldset>
    }
    @if (v.type === 'bargauge') {
      <fieldset>
        <legend>{{ 'panelx.bg.title' | translate }}</legend>
        <label class="pvx-field"><span>{{ 'panelx.bg.mode' | translate }}</span>
          <select class="pvx-select" [ngModel]="v.bargauge?.mode ?? 'basic'" (ngModelChange)="patch.emit({ bargauge: { ...v.bargauge, mode: $event } })">
            @for (o of ['basic', 'gradient', 'segmented']; track o) { <option [value]="o">{{ 'panelx.bg.mode_' + o | translate }}</option> }
          </select></label>
        <label class="pvx-field"><span>{{ 'panelx.bg.orientation' | translate }}</span>
          <select class="pvx-select" [ngModel]="v.bargauge?.orientation ?? 'horizontal'" (ngModelChange)="patch.emit({ bargauge: { ...v.bargauge, orientation: $event } })">
            <option value="horizontal">{{ 'panelx.bg.horizontal' | translate }}</option><option value="vertical">{{ 'panelx.bg.vertical' | translate }}</option>
          </select></label>
      </fieldset>
    }
    @if (v.type === 'dashlist') {
      <fieldset>
        <legend>{{ 'panelx.dashlist.title' | translate }}</legend>
        <label class="pvx-field"><span>{{ 'panelx.dashlist.show' | translate }}</span>
          <select class="pvx-select" [ngModel]="v.dashlist?.show ?? 'recent'" (ngModelChange)="dl({ show: $event })">
            @for (o of ['recent', 'favourites', 'search']; track o) { <option [value]="o">{{ 'panelx.dashlist.show_' + o | translate }}</option> }
          </select></label>
        @if (v.dashlist?.show === 'search') {
          <label class="pvx-field"><span>{{ 'panelx.dashlist.search' | translate }}</span>
            <input class="pvx-input" [ngModel]="v.dashlist?.search" (ngModelChange)="dl({ search: $event || undefined })" maxlength="100" /></label>
        }
        <label class="pvx-field"><span>{{ 'panelx.dashlist.tag' | translate }}</span>
          <input class="pvx-input" [ngModel]="v.dashlist?.tag" (ngModelChange)="dl({ tag: $event || undefined })" maxlength="40" placeholder="#exams" /></label>
        <label class="pvx-field"><span>{{ 'panelx.dashlist.folder' | translate }}</span>
          <select class="pvx-select" [ngModel]="v.dashlist?.folderId ?? ''" (ngModelChange)="dl({ folderId: $event || undefined })">
            <option value="">{{ 'panelx.dashlist.anyFolder' | translate }}</option>
            @for (f of folderRows(); track f.id) { <option [value]="f.id">{{ f.indent }}{{ f.name }}</option> }
          </select></label>
        <label class="pvx-field"><span>{{ 'panelx.dashlist.limit' | translate }}</span>
          <input class="pvx-input" type="number" min="1" max="50" [ngModel]="v.dashlist?.limit ?? 10" (ngModelChange)="dl({ limit: +$event || undefined })" /></label>
      </fieldset>
    }

    @if (hasData()) {
    <details class="more">
      <summary>{{ 'panelx.more' | translate }}</summary>

      <fieldset>
        <legend>{{ 'panelx.field.title' | translate }}</legend>
        <p class="hint">{{ 'panelx.field.hint' | translate }}</p>
        <ng-container *ngTemplateOutlet="fieldForm; context: { $implicit: v.defaults ?? {}, set: setDefaults }" />
      </fieldset>

      <fieldset>
        <legend>{{ 'panelx.override.title' | translate }}</legend>
        @for (o of v.overrides ?? []; track $index; let i = $index) {
          <div class="box">
            <div class="row">
              <select class="pvx-select" [ngModel]="o.match" (ngModelChange)="setOverride(i, { match: $event })" [attr.aria-label]="'panelx.override.match' | translate">
                @for (m of matches; track m) { <option [value]="m">{{ 'panelx.override.by_' + m | translate }}</option> }
              </select>
              @if (o.match === 'type') {
                <select class="pvx-select" [ngModel]="o.value" (ngModelChange)="setOverride(i, { value: $event })" [attr.aria-label]="'panelx.override.value' | translate">
                  @for (k of ['number', 'text', 'time']; track k) { <option [value]="k">{{ 'panelx.override.type_' + k | translate }}</option> }
                </select>
              } @else {
                <input class="pvx-input" [ngModel]="o.value" (ngModelChange)="setOverride(i, { value: $event })" maxlength="200" [attr.aria-label]="'panelx.override.value' | translate" />
              }
              <button type="button" class="pvx-btn small ghost" (click)="removeAt('overrides', i)">{{ 'panelx.remove' | translate }}</button>
            </div>
            <ng-container *ngTemplateOutlet="fieldForm; context: { $implicit: o.config, set: overrideSetter(i) }" />
          </div>
        }
        @if ((v.overrides?.length ?? 0) < maxOverrides) {
          <button type="button" class="pvx-btn small" (click)="patch.emit({ overrides: [...(v.overrides ?? []), { match: 'name', value: '', config: {} }] })">{{ 'panelx.override.add' | translate }}</button>
        }
      </fieldset>

      <fieldset>
        <legend>{{ 'panelx.mapping.title' | translate }}</legend>
        <p class="hint">{{ 'panelx.mapping.hint' | translate }}</p>
        @for (m of v.mappings ?? []; track $index; let i = $index) {
          <div class="row wrap">
            <select class="pvx-select" [ngModel]="m.kind" (ngModelChange)="setMapping(i, { kind: $event })" [attr.aria-label]="'panelx.mapping.kind' | translate">
              @for (k of mappingKinds; track k) { <option [value]="k">{{ 'panelx.mapping.kind_' + k | translate }}</option> }
            </select>
            @switch (m.kind) {
              @case ('range') {
                <input class="pvx-input num" type="number" [ngModel]="m.from" (ngModelChange)="setMapping(i, { from: num($event) })" [attr.aria-label]="'panelx.mapping.from' | translate" [placeholder]="'panelx.mapping.from' | translate" />
                <input class="pvx-input num" type="number" [ngModel]="m.to" (ngModelChange)="setMapping(i, { to: num($event) })" [attr.aria-label]="'panelx.mapping.to' | translate" [placeholder]="'panelx.mapping.to' | translate" />
              }
              @case ('special') {
                <select class="pvx-select" [ngModel]="m.special ?? 'null'" (ngModelChange)="setMapping(i, { special: $event })" [attr.aria-label]="'panelx.mapping.special' | translate">
                  @for (sp of specials; track sp) { <option [value]="sp">{{ 'panelx.mapping.special_' + sp | translate }}</option> }
                </select>
              }
              @default {
                <input class="pvx-input" [ngModel]="m.match" (ngModelChange)="setMapping(i, { match: $event })" maxlength="200" [attr.aria-label]="'panelx.mapping.match' | translate" [placeholder]="'panelx.mapping.match' | translate" />
              }
            }
            <input class="pvx-input" [ngModel]="m.text" (ngModelChange)="setMapping(i, { text: $event || undefined })" maxlength="100" [attr.aria-label]="'panelx.mapping.text' | translate" [placeholder]="'panelx.mapping.text' | translate" />
            <input type="color" [ngModel]="m.colour ?? '#1E3A8A'" (ngModelChange)="setMapping(i, { colour: $event })" [attr.aria-label]="'panelx.colour' | translate" />
            <button type="button" class="pvx-btn small ghost" (click)="removeAt('mappings', i)">{{ 'panelx.remove' | translate }}</button>
          </div>
        }
        @if ((v.mappings?.length ?? 0) < maxMappings) {
          <button type="button" class="pvx-btn small" (click)="patch.emit({ mappings: [...(v.mappings ?? []), { kind: 'value', match: '' }] })">{{ 'panelx.mapping.add' | translate }}</button>
        }
      </fieldset>

      <fieldset>
        <legend>{{ 'panelx.links.title' | translate }}</legend>
        <p class="hint">{{ 'panelx.links.hint' | translate }}</p>
        @for (l of v.links ?? []; track $index; let i = $index) {
          <div class="box">
            <input class="pvx-input" [ngModel]="l.title" (ngModelChange)="setLink(i, { title: $event })" maxlength="80" [attr.aria-label]="'panelx.links.name' | translate" [placeholder]="'panelx.links.name' | translate" />
            <input class="pvx-input mono" [ngModel]="l.url" (ngModelChange)="setLink(i, { url: $event })" maxlength="1000" placeholder="/d/fees?f.dept=\${value}"
              [attr.aria-label]="'panelx.links.url' | translate" [attr.aria-invalid]="!!l.url && !safeLink(l.url)" />
            @if (l.url && !safeLink(l.url)) { <p class="hint warn" role="alert">{{ 'panelx.links.unsafe' | translate }}</p> }
            <div class="row">
              <input class="pvx-input" [ngModel]="l.field" (ngModelChange)="setLink(i, { field: $event || undefined })" maxlength="100" [attr.aria-label]="'panelx.links.field' | translate" [placeholder]="'panelx.links.field' | translate" />
              <label class="pvx-check"><input type="checkbox" [ngModel]="!!l.newTab" (ngModelChange)="setLink(i, { newTab: $event || undefined })" />{{ 'panelx.links.newTab' | translate }}</label>
              <button type="button" class="pvx-btn small ghost" (click)="removeAt('links', i)">{{ 'panelx.remove' | translate }}</button>
            </div>
          </div>
        }
        @if ((v.links?.length ?? 0) < maxLinks) {
          <button type="button" class="pvx-btn small" (click)="patch.emit({ links: [...(v.links ?? []), { title: '', url: '' }] })">{{ 'panelx.links.add' | translate }}</button>
        }
      </fieldset>

      @if (isChart()) {
        <fieldset>
          <legend>{{ 'panelx.legend.title' | translate }}</legend>
          <div class="row wrap">
            <label class="pvx-field"><span>{{ 'panelx.legend.mode' | translate }}</span>
              <select class="pvx-select" [ngModel]="v.legend?.mode ?? 'list'" (ngModelChange)="lg({ mode: $event })">
                @for (o of ['list', 'table', 'hidden']; track o) { <option [value]="o">{{ 'panelx.legend.mode_' + o | translate }}</option> }
              </select></label>
            <label class="pvx-field"><span>{{ 'panelx.legend.placement' | translate }}</span>
              <select class="pvx-select" [ngModel]="v.legend?.placement ?? 'top'" (ngModelChange)="lg({ placement: $event })">
                @for (o of ['top', 'bottom', 'right']; track o) { <option [value]="o">{{ 'panelx.legend.at_' + o | translate }}</option> }
              </select></label>
            <label class="pvx-field"><span>{{ 'panelx.tooltip.title' | translate }}</span>
              <select class="pvx-select" [ngModel]="v.tooltip ?? 'all'" (ngModelChange)="patch.emit({ tooltip: $event })">
                @for (o of ['single', 'all', 'hidden']; track o) { <option [value]="o">{{ 'panelx.tooltip.' + o | translate }}</option> }
              </select></label>
          </div>
          <div class="row wrap" role="group" [attr.aria-label]="'panelx.legend.values' | translate">
            @for (lv of legendValues; track lv) {
              <label class="pvx-check"><input type="checkbox" [ngModel]="(v.legend?.values ?? []).includes(lv)" (ngModelChange)="toggleLegendValue(lv, $event)" />{{ 'panelx.legend.' + lv | translate }}</label>
            }
          </div>
        </fieldset>
      }

      @if (v.type === 'table') {
        <fieldset>
          <legend>{{ 'panelx.table.title' | translate }}</legend>
          <p class="hint">{{ 'panelx.table.hint' | translate }}</p>
          @for (c of v.table?.columns ?? []; track $index; let i = $index; let last = $last; let first = $first) {
            <div class="row wrap">
              <input class="pvx-input" [ngModel]="c.field" (ngModelChange)="setColumn(i, { field: $event })" maxlength="100" [attr.aria-label]="'panelx.table.column' | translate" [placeholder]="'panelx.table.column' | translate" />
              <select class="pvx-select" [ngModel]="c.display ?? 'text'" (ngModelChange)="setColumn(i, { display: $event === 'text' ? undefined : $event })" [attr.aria-label]="'panelx.table.display' | translate">
                @for (d of cellDisplays; track d) { <option [value]="d">{{ 'panelx.table.display_' + d | translate }}</option> }
              </select>
              <input class="pvx-input num" type="number" min="40" max="800" [ngModel]="c.width" (ngModelChange)="setColumn(i, { width: num($event) })" [attr.aria-label]="'panelx.table.width' | translate" [placeholder]="'panelx.table.width' | translate" />
              <label class="pvx-check"><input type="checkbox" [ngModel]="!!c.hidden" (ngModelChange)="setColumn(i, { hidden: $event || undefined })" />{{ 'panelx.table.hide' | translate }}</label>
              <button type="button" class="pvx-btn small ghost" [disabled]="first" (click)="moveColumn(i, -1)" [attr.aria-label]="'panelx.table.up' | translate">↑</button>
              <button type="button" class="pvx-btn small ghost" [disabled]="last" (click)="moveColumn(i, 1)" [attr.aria-label]="'panelx.table.down' | translate">↓</button>
              <button type="button" class="pvx-btn small ghost" (click)="removeColumn(i)">{{ 'panelx.remove' | translate }}</button>
            </div>
          }
          <button type="button" class="pvx-btn small" (click)="addColumn()">{{ 'panelx.table.add' | translate }}</button>
          <label class="pvx-field"><span>{{ 'panelx.table.footer' | translate }}</span>
            <select class="pvx-select" [ngModel]="v.table?.footer ?? ''" (ngModelChange)="patch.emit({ table: { ...v.table, footer: $event || undefined } })">
              <option value="">{{ 'panelx.table.noFooter' | translate }}</option>
              @for (fc of footerCalcs; track fc) { <option [value]="fc">{{ 'panelx.footer.' + fc | translate }}</option> }
            </select></label>
        </fieldset>
      }

      <label class="pvx-field"><span>{{ 'panelx.repeat.title' | translate }}</span>
        <select class="pvx-select" [ngModel]="v.repeat ?? ''" (ngModelChange)="patch.emit({ repeat: $event || undefined })">
          <option value="">{{ 'panelx.repeat.none' | translate }}</option>
          @for (f of repeatable(); track f.id) { <option [value]="f.id">{{ f.label || f.id }}</option> }
        </select>
        <small>{{ 'panelx.repeat.hint' | translate }}</small></label>
    </details>
    }

    <ng-template #fieldForm let-c let-set="set">
      <div class="grid">
        <label class="pvx-field"><span>{{ 'panelx.field.displayName' | translate }}</span>
          <input class="pvx-input" [ngModel]="c.displayName" (ngModelChange)="set({ displayName: $event || undefined })" maxlength="100" /></label>
        <label class="pvx-field"><span>{{ 'panelx.field.unit' | translate }}</span>
          <input class="pvx-input" [ngModel]="c.unit" (ngModelChange)="set({ unit: $event || undefined })" maxlength="12" placeholder="%, ₹, ms" /></label>
        <label class="pvx-field"><span>{{ 'panelx.field.decimals' | translate }}</span>
          <input class="pvx-input" type="number" min="0" max="6" [ngModel]="c.decimals" (ngModelChange)="set({ decimals: num($event) })" /></label>
        <label class="pvx-field"><span>{{ 'panelx.field.min' | translate }}</span>
          <input class="pvx-input" type="number" [ngModel]="c.min" (ngModelChange)="set({ min: num($event) })" /></label>
        <label class="pvx-field"><span>{{ 'panelx.field.max' | translate }}</span>
          <input class="pvx-input" type="number" [ngModel]="c.max" (ngModelChange)="set({ max: num($event) })" /></label>
        <label class="pvx-field"><span>{{ 'panelx.field.colourMode' | translate }}</span>
          <select class="pvx-select" [ngModel]="c.colourMode ?? ''" (ngModelChange)="set({ colourMode: $event || undefined })">
            <option value="">{{ 'panelx.field.colour_default' | translate }}</option>
            @for (cm of colourModes; track cm) { <option [value]="cm">{{ 'panelx.field.colour_' + cm | translate }}</option> }
          </select></label>
        @if (c.colourMode === 'fixed' || c.colourMode === 'gradient') {
          <label class="pvx-field"><span>{{ 'panelx.colour' | translate }}</span>
            <input type="color" [ngModel]="c.colour ?? '#1E3A8A'" (ngModelChange)="set({ colour: $event })" /></label>
        }
      </div>
    </ng-template>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; }
    fieldset { border: 1px solid var(--pvx-border); border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 8px; margin: 0; }
    legend { font-weight: 600; font-size: 13px; padding: 0 4px; }
    .more summary { cursor: pointer; font-weight: 600; padding: 6px 0; }
    .more[open] { display: flex; flex-direction: column; gap: 12px; }
    .row { display: flex; gap: 6px; align-items: center; }
    .row.wrap { flex-wrap: wrap; }
    .row > .pvx-input, .row > .pvx-select { flex: 1; min-width: 90px; }
    .num { max-width: 90px; }
    .box { display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: 6px; background: var(--pvx-bg-sunken); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 6px; }
    .hint { font-size: 12px; color: var(--pvx-text-muted); margin: 0; }
    .hint.warn { color: var(--pvx-warn-text); }
    .mono { font-family: var(--pvx-font-mono, monospace); }
    input[type=color] { width: 36px; height: 32px; padding: 0; border: 1px solid var(--pvx-border); border-radius: 6px; background: none; }
  `],
})
export class PanelOptionsEditorComponent {
  readonly viz = input.required<PanelViz>();
  readonly filters = input<DashboardFilter[]>([]);
  readonly patch = output<Partial<PanelViz>>();

  private readonly dashboardsApi = inject(DashboardsApiService);
  private readonly folders = signal<FolderItem[] | null>(null);
  /** Folders for the dashboard list panel's folder choice, fetched the first time that panel is edited. */
  readonly folderRows = computed(() => folderRows(this.folders() ?? []));
  private readonly loadFolders = effect(() => {
    if (this.viz().type !== 'dashlist' || this.folders() !== null) return;
    this.folders.set([]);
    this.dashboardsApi.folders().subscribe({ next: (f) => this.folders.set(f), error: () => undefined });
  });

  readonly matches = OVERRIDE_MATCHES;
  readonly mappingKinds = MAPPING_KINDS;
  readonly specials = SPECIAL_VALUES;
  readonly colourModes = COLOUR_MODES;
  readonly legendValues = LEGEND_VALUES;
  readonly cellDisplays = CELL_DISPLAYS;
  readonly footerCalcs = FOOTER_CALCS;
  readonly maxOverrides = MAX_OVERRIDES;
  readonly maxMappings = MAX_MAPPINGS;
  readonly maxLinks = MAX_LINKS;

  readonly hasData = computed(() => !['text', 'image', 'iframe', 'dashlist'].includes(this.viz().type));
  readonly isChart = computed(() => ['bar', 'line', 'area', 'pie', 'donut', 'timeseries', 'bargauge', 'state-timeline', 'status-history', 'heatmap'].includes(this.viz().type));
  readonly repeatable = computed(() => this.filters().filter((f) => f.type === 'select' && f.multiple));

  num(v: unknown): number | undefined {
    return v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v);
  }

  splitList(v: string): string[] | undefined {
    const list = v.split(',').map((s) => s.trim()).filter(Boolean);
    return list.length ? list : undefined;
  }

  safeLink(url: string) {
    return isSafeLinkTemplate(url);
  }

  ts(p: object) { this.patch.emit({ timeseries: { ...this.viz().timeseries, ...p } }); }
  dl(p: object) { this.patch.emit({ dashlist: { ...this.viz().dashlist, ...p } }); }
  lg(p: object) { this.patch.emit({ legend: { ...this.viz().legend, ...p } }); }

  readonly setDefaults = (p: Partial<PanelFieldConfig>) => this.patch.emit({ defaults: { ...this.viz().defaults, ...p } });

  overrideSetter(i: number) {
    return (p: Partial<PanelFieldConfig>) => this.setOverride(i, { config: { ...this.viz().overrides![i].config, ...p } });
  }

  private setAt<K extends 'overrides' | 'mappings' | 'links'>(key: K, i: number, p: object) {
    const list = [...((this.viz()[key] as object[] | undefined) ?? [])];
    list[i] = { ...list[i], ...p };
    this.patch.emit({ [key]: list } as Partial<PanelViz>);
  }

  setOverride(i: number, p: Partial<FieldOverride>) { this.setAt('overrides', i, p); }
  setMapping(i: number, p: Partial<ValueMapping>) { this.setAt('mappings', i, p); }
  setLink(i: number, p: Partial<DataLink>) { this.setAt('links', i, p); }

  removeAt(key: 'overrides' | 'mappings' | 'links', i: number) {
    const list = [...((this.viz()[key] as object[] | undefined) ?? [])];
    list.splice(i, 1);
    this.patch.emit({ [key]: list.length ? list : undefined } as Partial<PanelViz>);
  }

  toggleLegendValue(v: LegendValue, on: boolean) {
    const now = this.viz().legend?.values ?? [];
    const values = on ? [...now.filter((x) => x !== v), v] : now.filter((x) => x !== v);
    this.lg({ values: values.length ? values : undefined });
  }

  private columns(): TableColumn[] {
    return [...(this.viz().table?.columns ?? [])];
  }

  private setColumns(columns: TableColumn[]) {
    this.patch.emit({ table: { ...this.viz().table, columns: columns.length ? columns : undefined } });
  }

  setColumn(i: number, p: Partial<TableColumn>) {
    const c = this.columns();
    c[i] = { ...c[i], ...p };
    this.setColumns(c);
  }

  addColumn() { this.setColumns([...this.columns(), { field: '' }]); }
  removeColumn(i: number) { const c = this.columns(); c.splice(i, 1); this.setColumns(c); }
  moveColumn(i: number, by: number) {
    const c = this.columns();
    const [x] = c.splice(i, 1);
    c.splice(i + by, 0, x);
    this.setColumns(c);
  }
}
