/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnChanges, computed, inject, input, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { type DashboardPanel, type FilterValues, type PanelRole, isEmbedAllowed, isSafeImageSrc, toneFor } from '@paarvix/shared';
import type { ShareAccess } from '../../../core/services/share-api.service';
import { NgxEchartsDirective, provideEchartsCore } from 'ngx-echarts';
import type { ECharts, EChartsCoreOption } from 'echarts/core';
import { Subscription } from 'rxjs';
import { errorText } from '../../../core/services/admin-api.service';
import { PanelDataService, type PanelData } from '../../../core/services/panel-data.service';
import { ThemeService } from '../../../core/services/theme.service';
import { IconComponent } from '../../../core/ui/icon.component';
import { toneColour } from '../../../core/charts/chart-theme';
import { chartKindOf, chartSummary, echarts, numberFields, panelChartOptions, panelFields } from '../../../core/charts/panel-chart';
import { clockTime, formatCell, formatValue, isIsoDate, isNumeric } from '../../../core/charts/format';
import { type PanelSnapshot, download, downloadDataUrl, fileName, toCsv, toXlsx } from '../../../core/export/export';
import { EmbedsService } from '../../../core/services/embeds.service';

export type ViewerLayout = 'desktop' | 'phone' | 'wall';

/** A panel with no frame: its role decides how it is drawn, the layout decides how large. */
@Component({
  selector: 'pvx-viewer-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, NgxEchartsDirective, IconComponent, NgTemplateOutlet],
  providers: [provideEchartsCore({ echarts })],
  host: { '[class]': '"vp role-" + role() + " lay-" + layout()' },
  templateUrl: './viewer-panel.component.html',
  styleUrl: './viewer-panel.component.scss',
})
export class ViewerPanelComponent implements OnChanges {
  readonly dashboardId = input.required<string>();
  readonly panel = input.required<DashboardPanel>();
  readonly layout = input<ViewerLayout>('desktop');
  readonly asRole = input<string | null>(null);
  readonly refreshKey = input(0);
  /** Dashboard filter values in force. The server turns them into bound parameters. */
  readonly filters = input<FilterValues>({});
  /** Set on a share page: data comes through the link. */
  readonly share = input<ShareAccess | null>(null);
  /** Phone: a detail table opens full screen in a sheet. */
  readonly openDetail = output<{ panel: DashboardPanel; data: PanelData }>();
  readonly loaded = output<PanelData>();

  private readonly data = inject(PanelDataService);
  private readonly theme = inject(ThemeService);
  private readonly t = inject(TranslateService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly embeds = inject(EmbedsService);
  private chartInstance: ECharts | null = null;

  readonly result = signal<PanelData | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly asTable = signal(false);
  /** While a headline counts up on first load, the value being shown. */
  private readonly counting = signal<number | null>(null);
  private counted = false;
  private sub: Subscription | null = null;
  private lastKey = '';

  readonly role = computed<PanelRole>(() => this.panel().role ?? 'supporting');
  readonly type = computed(() => this.panel().viz.type);

  /**
   * How this panel is drawn. Mostly by its role; images and embedded pages are their own thing,
   * and a gauge is always a chart, even as a headline.
   */
  readonly mode = computed<'note' | 'headline' | 'detail' | 'chart' | 'image' | 'iframe'>(() => {
    const t = this.type();
    if (t === 'image' || t === 'iframe') return t;
    if (t === 'gauge') return 'chart';
    const r = this.role();
    return r === 'story' || r === 'supporting' ? 'chart' : r;
  });

  readonly imageSrc = computed(() => (isSafeImageSrc(this.panel().viz.src) ? this.panel().viz.src! : null));

  /**
   * The embedded page, only when it is https and its site is on the admin's list right now.
   * Angular needs the address marked as trusted to put it in an iframe; this is the one place that
   * does so, and only after the allow-list check. The frame is also sandboxed.
   */
  readonly frameSrc = computed<SafeResourceUrl | null>(() => {
    const url = this.panel().viz.url;
    if (this.type() !== 'iframe' || !isEmbedAllowed(url, this.embeds.domains())) return null;
    return this.sanitizer.bypassSecurityTrustResourceUrl(url!);
  });
  readonly embedsLoaded = this.embeds.loaded;

  ngOnChanges() {
    const p = this.panel();
    const key = `${this.dashboardId()}|${p.id}|${p.queryId}|${this.asRole()}|${this.refreshKey()}|${JSON.stringify(this.filters())}|${this.share()?.key ?? ''}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.sub?.unsubscribe();
    if (p.viz.type === 'iframe') this.embeds.ensure();
    if (p.viz.type === 'text' || p.viz.type === 'image' || p.viz.type === 'iframe' || !p.queryId) return;
    this.loading.set(!this.result());
    this.error.set('');
    this.sub = this.data.load(this.dashboardId(), p.id, this.asRole(), this.filters(), this.share()).subscribe({
      next: (r) => {
        this.result.set(r);
        this.loading.set(false);
        this.loaded.emit(r);
        if (!this.counted) this.countUp();
        this.counted = true;
      },
      error: (e) => {
        this.loading.set(false);
        this.error.set(errorText(e));
      },
    });
  }

  // ---------- columns ----------
  readonly numberFields = computed(() => numberFields(this.result()));
  private readonly fields = computed(() => panelFields(this.panel(), this.result()));
  readonly valueField = computed(() => this.fields().value);
  readonly labelField = computed(() => this.fields().label);
  private fmt(v: number) {
    return formatValue(v, this.panel().viz);
  }

  // ---------- headline ----------
  /**
   * A headline from a one-row query shows that value. From a query that returns a series
   * (for example Count by month, oldest first) it shows the latest value, the change from
   * the one before, and the whole series as a trend line.
   */
  readonly headline = computed(() => {
    const r = this.result();
    const f = this.valueField();
    if (!r || !r.rows.length || !f) return null;
    const series = r.rows.map((row) => Number(row[f])).filter((v) => Number.isFinite(v));
    const latest = series[series.length - 1];
    const previous = series.length > 1 ? series[series.length - 2] : null;
    const delta = previous === null ? null : latest - previous;
    const pct = previous ? (delta! / Math.abs(previous)) * 100 : null;
    const lastLabel = series.length > 1 ? r.rows[r.rows.length - 2][this.labelField()] : null;
    return {
      value: this.fmt(latest),
      exact: formatValue(latest, { ...this.panel().viz, numberFormat: 'full' }),
      /** Coloured by the author's thresholds, if any. */
      colour: toneColour(toneFor(latest, this.panel().viz.thresholds), this.layout() === 'wall' || this.theme.theme() === 'dark'),
      delta,
      deltaText: delta === null ? '' : `${delta > 0 ? '+' : delta < 0 ? '−' : ''}${formatValue(Math.abs(delta), { numberFormat: this.panel().viz.numberFormat })}${pct !== null && Number.isFinite(pct) ? ` (${Math.abs(pct).toFixed(1)}%)` : ''}`,
      since: lastLabel === null || lastLabel === undefined ? '' : isIsoDate(lastLabel) ? new Date(String(lastLabel)).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : formatCell(lastLabel),
      spark: series.length > 2 ? this.sparkPath(series.slice(-24)) : null,
      // Green when the change is good news, red when bad; neutral unless the author said which way is good.
      tone: delta === null || delta === 0 || !this.panel().viz.goodWhen ? 'neutral' : (delta > 0) === (this.panel().viz.goodWhen === 'up') ? 'good' : 'bad',
    };
  });

  /**
   * The one authored moment: a headline counts up to its value the first time it loads.
   * Short, eased to a stop, and skipped entirely when reduced motion is asked for.
   */
  private countUp() {
    if (this.role() !== 'headline' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = this.result();
    const f = this.valueField();
    const target = r && f && r.rows.length ? Number(r.rows[r.rows.length - 1][f]) : NaN;
    if (!Number.isFinite(target) || target === 0) return;
    const start = performance.now(), duration = 700;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(2, -10 * t); // exponential ease-out
      this.counting.set(t >= 1 ? null : target * eased);
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  readonly displayValue = computed(() => {
    const h = this.headline();
    const n = this.counting();
    if (!h) return '';
    if (n === null) return h.value;
    const target = Number(this.result()!.rows[this.result()!.rows.length - 1][this.valueField()]);
    // Count in whole numbers when the final value is whole, so digits do not flicker.
    return this.fmt(Number.isInteger(target) && Math.abs(target) < 1e5 ? Math.round(n) : n);
  });

  /** A small trend line as an SVG path, 100 by 28 units. */
  private sparkPath(values: number[]): { line: string; area: string } {
    const min = Math.min(...values), max = Math.max(...values);
    const span = max - min || 1;
    const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 26 - ((v - min) / span) * 24]);
    const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    return { line, area: `${line} L100,28 L0,28 Z` };
  }

  // ---------- charts ----------
  readonly chartKind = computed(() => chartKindOf(this.panel()));

  readonly tooMany = computed(() => {
    const n = this.result()?.rows.length ?? 0;
    const k = this.chartKind();
    if (k === 'gauge' || k === 'heatmap') return false;
    return k === 'pie' || k === 'donut' ? n > 9 : n > 60;
  });

  private readonly dark = computed(() => this.layout() === 'wall' || this.theme.theme() === 'dark');

  readonly chart = computed<EChartsCoreOption>(() => panelChartOptions(this.panel(), this.result(), {
    dark: this.dark(),
    size: this.layout() === 'wall' ? 'wall' : this.layout() === 'phone' || this.role() === 'supporting' ? 'compact' : 'regular',
    otherLabel: this.t.instant('dashboards.other'),
  }));

  /** Read out instead of the picture; the full numbers are one press away in the table view. */
  readonly summary = computed(() => chartSummary(this.panel(), this.result(), this.t.instant('dashboards.viz.' + this.type())));

  onChartInit(c: ECharts) {
    this.chartInstance = c;
  }

  /** Table cells in the value column take the threshold colour, with the number itself unchanged. */
  cellColour(field: string, v: unknown): string | null {
    if (field !== this.valueField() || !this.panel().viz.thresholds?.length || !isNumeric(v)) return null;
    return toneColour(toneFor(Number(v), this.panel().viz.thresholds), this.dark());
  }

  // ---------- export ----------
  readonly menuOpen = signal(false);
  readonly exporting = signal(false);
  readonly canPng = computed(() => this.mode() === 'chart' && !this.asTable() && !!this.result()?.rows.length);

  /** The rows this person was shown (row rules already applied by the server), every one of them. */
  private exportData() {
    const r = this.result();
    return r ? { fields: r.fields, rows: r.rows } : null;
  }

  exportCsv() {
    const d = this.exportData();
    if (d) download(toCsv(d), fileName(this.panel().title, 'csv'));
    this.menuOpen.set(false);
  }

  async exportXlsx() {
    const d = this.exportData();
    if (!d) return;
    this.exporting.set(true);
    try {
      download(await toXlsx(d, this.panel().title), fileName(this.panel().title, 'xlsx'));
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.exporting.set(false);
      this.menuOpen.set(false);
    }
  }

  exportPng() {
    const url = this.pngDataUrl();
    if (url) downloadDataUrl(url, fileName(this.panel().title, 'png'));
    this.menuOpen.set(false);
  }

  private pngDataUrl(): string | null {
    if (!this.chartInstance || this.chartInstance.isDisposed()) return null;
    return this.chartInstance.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: this.dark() ? '#0B1220' : '#FFFFFF' });
  }

  onMenuKey(e: KeyboardEvent) {
    if (e.key === 'Escape') this.menuOpen.set(false);
  }

  /** For the whole-dashboard picture. */
  snapshot(): PanelSnapshot | null {
    const p = this.panel();
    const title = p.title;
    const m = this.mode();
    if (m === 'headline') return { title, value: this.headline()?.value ?? '—' };
    if (m === 'chart' && !this.asTable()) {
      const image = this.pngDataUrl();
      if (image) return { title, image };
    }
    const d = this.exportData();
    if (d) return { title, rows: { fields: d.fields, rows: d.rows.slice(0, 12).map((row) => Object.fromEntries(d.fields.map((f) => [f, formatCell(row[f])]))) } };
    if (m === 'note' && p.viz.text) return { title, value: p.viz.text.slice(0, 60) };
    return null;
  }

  // ---------- tables ----------
  readonly previewRows = computed(() => {
    const r = this.result();
    if (!r) return [];
    return r.rows.slice(0, this.layout() === 'phone' ? 5 : 200);
  });

  cell(v: unknown) {
    return formatCell(v);
  }

  isNum(v: unknown) {
    return isNumeric(v);
  }

  readonly updated = computed(() => {
    const r = this.result();
    return r ? clockTime(new Date(r.ranAt)) : '';
  });
}
