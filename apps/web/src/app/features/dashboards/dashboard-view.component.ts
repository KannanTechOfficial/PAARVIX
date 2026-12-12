/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import {
  DASHBOARD_COLUMNS, type DashboardConfig, type DashboardFilter, type DashboardPanel, type DashboardSection, type FilterValues, MAX_PANELS, MAX_SECTIONS, PANEL_ROLES, PANEL_VIZ_TYPES,
  CHART_VIZ_TYPES, MAX_IMAGE_DATA_URL, MAX_THRESHOLDS, type PanelThreshold, type PanelVizType, THRESHOLD_TONES,
  defaultRole, effectiveFilterValues, filterValuesFromParams, isEmbedAllowed, needsQuery, panelQueriesOf, upgradeDashboardConfig,
  DEFAULT_TIME_RANGE, TIME_KEY, refreshMs, resolveTimeRange, SNAPSHOT_EXPIRY_CHOICES, type SnapshotExpiry,
  DEFAULT_TIME_ZONE, type DashboardLink, type PanelLink, TZ_KEY, type TimeOptions, WEEK_STARTS, type WeekStart, isTimeZone, visibleFilters,
} from '@paarvix/shared';
import { DashboardLinksComponent } from './links/dashboard-links.component';
import { DashboardLinksEditorComponent, PanelExtrasEditorComponent } from './links/links-editor.component';
import { TimeRangeBarComponent } from './time/time-range-bar.component';
import { CompactType, DisplayGrid, Gridster, type GridsterConfig, GridsterItem, type GridsterItemConfig, GridType } from 'angular-gridster2';
import { AuthService } from '../../core/services/auth.service';
import { AdminApiService, type AdminUser, type Role, errorText } from '../../core/services/admin-api.service';
import { DashboardsApiService, type DashboardItem } from '../../core/services/dashboards-api.service';
import { IconComponent } from '../../core/ui/icon.component';
import { QueriesApiService, type SavedQuery, type SourceItem } from '../queries/queries-api.service';
import { PanelQueriesEditorComponent } from './panel-queries-editor.component';
import { PanelComponent } from './panel.component';
import { AppBarService } from '../../core/services/app-bar.service';
import { DashboardCanvasComponent } from './viewer/dashboard-canvas.component';
import { ThemeService } from '../../core/services/theme.service';
import { downloadDataUrl, fileName } from '../../core/export/export';
import { downloadDashboardFile, downloadDashboardYaml } from './io/dashboard-file';
import { History } from '../../core/history/history';
import { EmbedsService } from '../../core/services/embeds.service';
import { FilterBarComponent, type OptionsLoader } from './filters/filter-bar.component';
import { FilterEditorComponent } from './filters/filter-editor.component';
import { PanelOptionsEditorComponent } from './panel-options-editor.component';
import { filterParams } from './filters/filter-text';
import { SharePanelComponent } from './share/share-panel.component';
import { SnapshotsApiService } from '../../core/services/snapshots-api.service';

/** Gridster keeps its own position fields; the panel rides along. */
type GridItem = GridsterItemConfig & { panel: DashboardPanel };

/** What one undo step restores: everything the editor can change. */
interface EditorState {
  items: GridItem[];
  sections: DashboardSection[];
  title: string;
  description: string;
  roleIds: string[];
}

const ROW_PX = 80;
const clone = <T,>(v: T): T => structuredClone(v);
/** Larger uploads are scaled down to this width before they are stored in the dashboard. */
const IMAGE_MAX_PX = 1200;
const newId = () => `p${Math.random().toString(36).slice(2, 10)}`;

@Component({
  selector: 'pvx-dashboard-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule, RouterLink, TranslatePipe, IconComponent, PanelComponent, Gridster, GridsterItem, DashboardCanvasComponent,
    FilterBarComponent, FilterEditorComponent, SharePanelComponent, PanelOptionsEditorComponent, TimeRangeBarComponent, PanelQueriesEditorComponent,
    DashboardLinksComponent, DashboardLinksEditorComponent, PanelExtrasEditorComponent,
  ],
  templateUrl: './dashboard-view.component.html',
  styleUrl: './dashboard-view.component.scss',
})
export class DashboardViewComponent implements OnInit, OnDestroy {
  private readonly appBar = inject(AppBarService);
  private readonly titleEl = viewChild<ElementRef<HTMLElement>>('pageTitle');
  private readonly canvas = viewChild(DashboardCanvasComponent);
  private readonly themeService = inject(ThemeService);
  readonly exportingPng = signal(false);

  /** The whole dashboard as one PNG. */
  async downloadPng() {
    const c = this.canvas();
    const d = this.dashboard();
    if (!c || !d) return;
    this.exportingPng.set(true);
    try {
      downloadDataUrl(await c.exportPng(d.title, this.themeService.theme() === 'dark'), fileName(d.title, 'png'));
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.exportingPng.set(false);
    }
  }
  readonly exportingJson = signal(false);

  /** Dashboards as code: this dashboard and its queries as a JSON file. */
  downloadJson() {
    const d = this.dashboard();
    if (!d) return;
    this.exportingJson.set(true);
    this.api.exportFile({ ids: [d.id] }).subscribe({
      next: (doc) => {
        downloadDashboardFile(doc, d.title);
        if (doc.warnings.length) this.error.set(doc.warnings.join(' · '));
        this.exportingJson.set(false);
      },
      error: (e) => {
        this.error.set(errorText(e));
        this.exportingJson.set(false);
      },
    });
  }
  /** The same file as YAML, easier to read and review in Git. */
  downloadYaml() {
    const d = this.dashboard();
    if (!d) return;
    this.exportingJson.set(true);
    this.api.exportYaml({ ids: [d.id] }).subscribe({
      next: (r) => {
        downloadDashboardYaml(r.text, d.title);
        if (r.warnings.length) this.error.set(r.warnings.join(' · '));
        this.exportingJson.set(false);
      },
      error: (e) => {
        this.error.set(errorText(e));
        this.exportingJson.set(false);
      },
    });
  }
  private titleObserver: IntersectionObserver | null = null;

  constructor() {
    // ?snapshot=1 (from Ctrl+K): open the "take a snapshot" form, then drop the flag from the address.
    effect(() => {
      if (this.query()?.get('snapshot') !== '1') return;
      this.showSnapshot.set(true);
      void this.router.navigate([], { queryParams: { snapshot: null }, queryParamsHandling: 'merge', replaceUrl: true });
    });
    // The phone top bar takes over the title once the large one scrolls out of view.
    effect(() => {
      this.appBar.title.set(this.dashboard()?.title ?? '');
      const el = this.titleEl()?.nativeElement;
      this.titleObserver?.disconnect();
      if (!el || !('IntersectionObserver' in window)) return;
      this.titleObserver = new IntersectionObserver(([e]) => this.appBar.showTitle.set(!e.isIntersecting), { rootMargin: '-56px 0px 0px 0px' });
      this.titleObserver.observe(el);
    });
  }

  ngOnDestroy() {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.titleObserver?.disconnect();
    this.appBar.title.set('');
    this.appBar.showTitle.set(false);
  }

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(DashboardsApiService);
  private readonly admin = inject(AdminApiService);
  private readonly queries = inject(QueriesApiService);
  readonly auth = inject(AuthService);
  private readonly t = inject(TranslateService);

  readonly dashboard = signal<DashboardItem | null>(null);
  readonly error = signal('');
  readonly notice = signal('');
  readonly editing = signal(false);
  readonly saving = signal(false);
  readonly refreshKey = signal(0);
  readonly asRole = signal<string | null>(null);
  readonly roles = signal<Role[]>([]);
  readonly teams = signal<{ id: string; name: string }[]>([]);
  teamIds = new Set<string>();
  readonly people = signal<AdminUser[]>([]);
  readonly savedQueries = signal<SavedQuery[]>([]);
  /** Data sources for queries written inside a panel. */
  readonly sources = signal<SourceItem[]>([]);

  // Editor state
  readonly items = signal<GridItem[]>([]);
  readonly selected = signal<string | null>(null);
  readonly showSettings = signal(false);
  title = '';
  description = '';
  roleIds = new Set<string>();

  readonly vizTypes = PANEL_VIZ_TYPES;
  readonly roles_ = PANEL_ROLES;
  readonly sections = signal<DashboardSection[]>([]);
  readonly canManage = computed(() => this.auth.can('dashboards:write') && !this.auth.user()?.locked);
  readonly canPreview = computed(() => this.canManage() && this.auth.can('roles:read'));
  readonly previewRoleName = computed(() => {
    const as = this.asRole();
    if (as?.startsWith('user:')) return this.people().find((u) => u.id === as.slice(5))?.name ?? '';
    return this.roles().find((r) => r.id === as)?.name ?? '';
  });
  readonly panels = computed(() => this.dashboard()?.config?.panels ?? []);
  readonly selectedItem = computed(() => this.items().find((i) => i.panel.id === this.selected()) ?? null);

  // ---------- filters ----------
  private readonly query = toSignal(this.route.queryParamMap);
  /** ?kiosk=1: the dashboard alone, without its header and bars (the shell hides the menu). Esc leaves. */
  readonly kiosk = computed(() => this.query()?.get('kiosk') === '1');
  readonly filters = computed<DashboardFilter[]>(() => upgradeDashboardConfig(this.dashboard()?.config).filters);
  readonly barFilters = computed(() => visibleFilters(this.filters()));
  readonly links = computed<DashboardLink[]>(() => upgradeDashboardConfig(this.dashboard()?.config).links ?? []);
  /** The address parameters, for links that carry the time range and filters along. */
  readonly addressParams = computed<Record<string, string[]>>(() => {
    const q = this.query();
    return q ? Object.fromEntries(q.keys.map((k) => [k, q.getAll(k)])) : {};
  });
  /** ?view=<panel>: one panel on its own. Esc goes back. */
  readonly viewPanel = computed(() => this.query()?.get('view') || null);
  setView(key: string | null) {
    this.router.navigate([], { queryParams: { view: key }, queryParamsHandling: 'merge' });
  }
  /** What the address says. Absent filters fall back to their defaults in filterValues. */
  readonly givenFilters = computed<FilterValues>(() => {
    const q = this.query();
    return q ? filterValuesFromParams((k) => q.getAll(k), this.filters()) : {};
  });
  readonly filterValues = computed(() => effectiveFilterValues(this.filters(), this.givenFilters()));
  readonly tvParams = computed(() => {
    const p = filterParams(this.filters(), this.givenFilters());
    const t = this.query()?.get('t');
    return { ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null)), ...(t && { t }) };
  });
  readonly loadOptions: OptionsLoader = (filterId, parents) => this.api.filterOptions(this.dashboard()!.id, filterId, this.asRole(), parents);
  readonly editFilters = signal<DashboardFilter[]>([]);

  // ---------- time range and auto-refresh (address: t and refresh) ----------
  readonly timeConfig = computed(() => upgradeDashboardConfig(this.dashboard()?.config).time ?? null);
  /** The dashboard's zone ("browser" or none: the viewer's own) and week start, for calendar ranges. */
  readonly timeOptions = computed<TimeOptions>(() => {
    const tz = this.timeConfig()?.timezone;
    return { timeZone: tz && tz !== 'browser' ? tz : browserZone(), weekStart: this.timeConfig()?.weekStart };
  });
  readonly zoneLabel = computed(() => (this.timeOptions().timeZone !== browserZone() ? this.timeOptions().timeZone ?? '' : ''));
  readonly timeValue = computed(() => {
    const t = this.query()?.get('t');
    return t && resolveTimeRange(t) ? t : this.timeConfig()?.default ?? DEFAULT_TIME_RANGE;
  });
  readonly refreshValue = computed(() => {
    const r = this.query()?.get('refresh');
    return r && (r === 'off' || refreshMs(r)) ? r : this.timeConfig()?.refresh ?? 'off';
  });
  /** Filter values plus the time range, which the server reads from the reserved $time key. */
  readonly panelFilters = computed<FilterValues>(() => (this.timeConfig()
    ? { ...this.filterValues(), [TIME_KEY]: [this.timeValue()], [TZ_KEY]: [browserZone()] }
    : this.filterValues()));
  readonly editShowTime = signal(false);
  readonly editTimezone = signal('browser');
  readonly editWeekStart = signal<WeekStart>('monday');
  readonly editLinks = signal<DashboardLink[]>([]);
  readonly weekStarts = WEEK_STARTS;
  /** Zones offered in the editor: the viewer's own, UTC, India, and the rest this browser knows. */
  readonly zones = zoneList();
  /** Multi-choice dropdowns a section can repeat for. */
  readonly repeatFilters = computed(() => this.editFilters().filter((f) => f.type === 'select' && f.multiple));
  private refreshTimer: ReturnType<typeof setInterval> | null = null;
  private readonly autoRefresh = effect(() => {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = null;
    const ms = this.timeConfig() ? refreshMs(this.refreshValue()) : null;
    // A relative range moves on with every refresh; the panels reload because refreshKey changes.
    if (ms && !this.editing()) this.refreshTimer = setInterval(() => this.refresh(), ms);
  });

  setTime(value: string) {
    this.router.navigate([], { queryParams: { t: value }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  setRefresh(value: string) {
    this.router.navigate([], { queryParams: { refresh: value }, queryParamsHandling: 'merge', replaceUrl: true });
  }
  readonly showFilterEditor = signal(false);
  readonly showShare = signal(false);

  // ---------- snapshots ----------
  private readonly snapshots = inject(SnapshotsApiService);
  readonly showSnapshot = signal(false);
  readonly snapBusy = signal(false);
  readonly snapshotExpiries = SNAPSHOT_EXPIRY_CHOICES;
  snapName = '';
  snapExpires: SnapshotExpiry = '7d';

  /** Freezes what is on screen now: the server runs each panel as this person, with the filters and time range in force. */
  takeSnapshot() {
    const d = this.dashboard();
    if (!d || this.snapBusy()) return;
    this.snapBusy.set(true);
    this.error.set('');
    this.snapshots.create(d.id, { name: this.snapName.trim() || undefined, expires: this.snapExpires, filters: this.panelFilters() }).subscribe({
      next: (s) => {
        this.snapBusy.set(false);
        this.snapName = '';
        this.showSnapshot.set(false);
        void this.router.navigate(['/snapshots', s.id]);
      },
      error: (e) => {
        this.snapBusy.set(false);
        this.error.set(errorText(e));
      },
    });
  }

  /** Filter changes go into the address, so a filtered view can be bookmarked, shared or put on a TV. */
  setFilters(patch: FilterValues) {
    const merged = { ...this.givenFilters(), ...patch };
    this.router.navigate([], { queryParams: filterParams(this.filters(), merged), queryParamsHandling: 'merge', replaceUrl: true });
  }

  resetFilters() {
    const cleared = Object.fromEntries(this.filters().map((f) => [`f.${f.id}`, null]));
    this.router.navigate([], { queryParams: cleared, queryParamsHandling: 'merge', replaceUrl: true });
  }

  readonly gridOptions: GridsterConfig = {
    gridType: GridType.VerticalFixed,
    fixedRowHeight: ROW_PX,
    minCols: DASHBOARD_COLUMNS,
    maxCols: DASHBOARD_COLUMNS,
    minRows: 6,
    margin: 12,
    outerMargin: false,
    compactType: CompactType.CompactUp,
    displayGrid: DisplayGrid.OnDragAndResize,
    pushItems: true,
    draggable: { enabled: true, ignoreContent: true, dragHandleClass: 'drag' },
    resizable: { enabled: true },
    minItemCols: 2,
    minItemRows: 2,
    itemChangeCallback: () => {
      this.items.update((list) => [...list]);
      this.record('grid');
    },
  };

  // ---------- undo and redo ----------
  readonly history = new History<EditorState>();
  private readonly embeds = inject(EmbedsService);
  readonly embedDomains = this.embeds.domains;
  readonly thresholdTones = THRESHOLD_TONES;
  readonly maxThresholds = MAX_THRESHOLDS;

  private snapshot(): EditorState {
    return {
      items: this.items().map((i) => ({ x: i.x, y: i.y, cols: i.cols, rows: i.rows, panel: clone(i.panel) })),
      sections: clone(this.sections()),
      title: this.title,
      description: this.description,
      roleIds: [...this.roleIds].sort(),
    };
  }

  /** Called after every change. Changes with the same key close together are one step. */
  record(key = '') {
    if (this.editing()) this.history.commit(this.snapshot(), key);
  }

  private restore(s: EditorState) {
    this.items.set(s.items.map((i) => ({ ...i, panel: clone(i.panel) })));
    this.sections.set(clone(s.sections));
    this.title = s.title;
    this.description = s.description;
    this.roleIds = new Set(s.roleIds);
    if (!s.items.some((i) => i.panel.id === this.selected())) this.selected.set(null);
    (this.gridOptions['api'] as { optionsChanged?: () => void } | undefined)?.optionsChanged?.();
  }

  undo() {
    const s = this.history.undo();
    if (s) this.restore(s);
  }

  redo() {
    const s = this.history.redo();
    if (s) this.restore(s);
  }

  /**
   * Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z or Ctrl+Y redoes. Inside a text box the browser's own undo
   * for that box applies instead.
   */
  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && this.viewPanel() && !this.editing()) {
      this.setView(null);
      return;
    }
    if (e.key === 'Escape' && this.kiosk()) {
      this.router.navigate([], { queryParams: { kiosk: null }, queryParamsHandling: 'merge' });
      return;
    }
    if (!this.editing() || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) {
      e.preventDefault();
      this.undo();
    } else if ((k === 'z' && e.shiftKey) || (k === 'y' && !e.shiftKey)) {
      e.preventDefault();
      this.redo();
    }
  }

  ngOnInit() {
    this.route.paramMap.subscribe((p) => {
      const id = p.get('id');
      if (id) this.load(id);
    });
    if (this.canManage()) {
      this.admin.roles().subscribe({ next: (r) => this.roles.set(r), error: () => undefined });
      if (this.auth.can('users:read')) {
        this.admin.users().subscribe({ next: (u) => this.people.set(u.filter((x) => x.isActive)), error: () => undefined });
      }
    }
  }

  private load(id: string) {
    this.error.set('');
    this.api.get(id, this.asRole()).subscribe({
      next: (d) => {
        if (d.template) {
          this.router.navigateByUrl(d.slug === 'student-portfolio' ? '/dashboards/student-portfolio' : '/dashboards/college-analytics');
          return;
        }
        this.dashboard.set(d);
        if (this.route.snapshot.queryParamMap.get('edit') && d.canEdit) this.startEdit();
        const add = this.route.snapshot.queryParamMap.get('addQuery');
        if (add && d.canEdit) this.startEdit(add);
      },
      error: (e) => {
        this.dashboard.set(null);
        this.error.set(e?.status === 404 ? this.t.instant('dashboards.notFound') : errorText(e));
      },
    });
  }

  refresh() {
    this.refreshKey.update((k) => k + 1);
  }

  /** Shows the dashboard as a chosen role would see it. The server checks the role, so this is exact. */
  previewAs(roleId: string) {
    this.asRole.set(roleId || null);
    const d = this.dashboard();
    if (d) this.load(d.id);
  }

  // ---------- editing ----------
  startEdit(addQueryId?: string) {
    const d = this.dashboard();
    if (!d?.canEdit) return;
    this.asRole.set(null);
    this.title = d.title;
    this.description = d.description ?? '';
    this.roleIds = new Set(d.roleIds ?? []);
    this.teamIds = new Set(d.teamIds ?? []);
    if (d.canManage && !this.teams().length) this.admin.teams().subscribe({ next: (t) => this.teams.set(t), error: () => undefined });
    const cfg = upgradeDashboardConfig(d.config);
    this.sections.set(cfg.sections.map((s) => ({ ...s })));
    this.items.set(cfg.panels.map((p) => ({ x: p.x, y: p.y, cols: p.w, rows: p.h, panel: { ...p, viz: { ...p.viz } } })));
    this.editFilters.set(cfg.filters.map((f) => ({ ...f })));
    this.editShowTime.set(!!cfg.time);
    // New pickers on an Indian browser default to India time; elsewhere to the viewer's own zone.
    this.editTimezone.set(cfg.time?.timezone ?? (browserZone() === DEFAULT_TIME_ZONE ? DEFAULT_TIME_ZONE : 'browser'));
    this.editWeekStart.set(cfg.time?.weekStart ?? 'monday');
    this.editLinks.set((cfg.links ?? []).map((l) => ({ ...l })));
    this.showShare.set(false);
    this.selected.set(null);
    this.editing.set(true);
    this.history.reset(this.snapshot());
    this.embeds.ensure();
    if (this.auth.can('datasources:query')) this.queries.sources().subscribe({ next: (list) => this.sources.set(list), error: () => undefined });
    this.queries.saved().subscribe({
      next: (q) => {
        this.savedQueries.set(q);
        if (addQueryId) {
          const found = q.find((x) => x.id === addQueryId);
          if (found) this.addPanel(found.id, found.name);
          this.router.navigate([], { queryParams: { addQuery: null }, queryParamsHandling: 'merge', replaceUrl: true });
        }
      },
      error: () => undefined,
    });
  }

  cancelEdit() {
    this.editing.set(false);
    this.selected.set(null);
  }

  addPanel(queryId?: string, title?: string) {
    if (this.items().length >= MAX_PANELS) {
      this.error.set(this.t.instant('dashboards.tooMany', { count: MAX_PANELS }));
      return;
    }
    const y = Math.max(0, ...this.items().map((i) => i.y + i.rows));
    const type: PanelVizType = queryId || this.savedQueries().length ? 'bar' : 'text';
    const section = this.sections()[this.sections().length - 1]?.id ?? 'main';
    const hasStory = this.items().some((i) => i.panel.section === section && i.panel.role === 'story');
    const panel: DashboardPanel = {
      id: newId(),
      title: title ?? '',
      queryId: queryId ?? this.savedQueries()[0]?.id,
      viz: { type, text: '' },
      role: defaultRole(type, !hasStory),
      section,
      x: 0, y, w: 6, h: 4,
    };
    this.items.update((list) => [...list, { x: 0, y, cols: 6, rows: 4, panel }]);
    this.selected.set(panel.id);
    this.record();
  }

  removePanel(id: string) {
    this.items.update((list) => list.filter((i) => i.panel.id !== id));
    if (this.selected() === id) this.selected.set(null);
    this.record();
  }

  updatePanel(id: string, patch: Partial<DashboardPanel>, vizPatch?: Partial<DashboardPanel['viz']>) {
    this.items.update((list) => list.map((i) => {
      if (i.panel.id !== id) return i;
      const panel = { ...i.panel, ...patch, viz: { ...i.panel.viz, ...(vizPatch ?? {}) } };
      if (!needsQuery(panel.viz.type)) {
        panel.queryId = undefined;
        panel.queries = undefined;
        panel.expressions = undefined;
        panel.merge = undefined;
        panel.queryOptions = undefined;
      } else if (!panelQueriesOf(panel).length) panel.queryId = this.savedQueries()[0]?.id;
      return { ...i, panel };
    }));
    this.record(`p:${id}:${Object.keys(patch).join(',')}:${Object.keys(vizPatch ?? {}).join(',')}`);
  }

  isChart(type: PanelVizType) {
    return CHART_VIZ_TYPES.includes(type);
  }

  hasQuery(type: PanelVizType) {
    return needsQuery(type);
  }

  /** Extra series typed as "Boys, Girls". */
  seriesText(list?: string[]) {
    return (list ?? []).join(', ');
  }

  setSeries(id: string, text: string) {
    const list = text.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8);
    this.updatePanel(id, {}, { series: list.length ? list : undefined });
  }

  numOrUndefined(v: unknown): number | undefined {
    if (v === '' || v === null || v === undefined) return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }

  // ---------- thresholds ----------
  addThreshold(id: string, current: PanelThreshold[] | undefined) {
    const list = [...(current ?? [])];
    if (list.length >= MAX_THRESHOLDS) return;
    const last = list[list.length - 1]?.value ?? 0;
    list.push({ value: list.length ? last + 10 : 50, tone: list.length ? 'good' : 'warn' });
    this.updatePanel(id, {}, { thresholds: list });
  }

  setThreshold(id: string, current: PanelThreshold[], index: number, patch: Partial<PanelThreshold>) {
    const list = current.map((t, i) => (i === index ? { ...t, ...patch } : t));
    if (list.some((t) => !Number.isFinite(t.value))) return;
    this.updatePanel(id, {}, { thresholds: list });
  }

  removeThreshold(id: string, current: PanelThreshold[], index: number) {
    const list = current.filter((_, i) => i !== index);
    this.updatePanel(id, {}, { thresholds: list.length ? list : undefined });
  }

  // ---------- images and embedded pages ----------
  embedAllowed(url?: string) {
    return isEmbedAllowed(url, this.embedDomains());
  }

  /**
   * An uploaded image is kept inside the dashboard, so it is checked and, when large, scaled down
   * in the browser first. SVG is refused, since it can carry scripts.
   */
  async uploadImage(id: string, input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
      this.error.set(this.t.instant('dashboards.image.badType'));
      return;
    }
    try {
      let url = await readAsDataUrl(file);
      if (url.length > MAX_IMAGE_DATA_URL) url = await shrink(url, file.type);
      if (url.length > MAX_IMAGE_DATA_URL) {
        this.error.set(this.t.instant('dashboards.image.tooLarge'));
        return;
      }
      this.error.set('');
      this.updatePanel(id, {}, { src: url });
    } catch {
      this.error.set(this.t.instant('dashboards.image.badType'));
    }
  }

  /** Changing the chart type also moves the panel to that type's usual role, unless the author picked another. */
  setVizType(id: string, type: PanelVizType) {
    const item = this.items().find((i) => i.panel.id === id);
    const wasDefault = !item?.panel.role || item.panel.role === defaultRole(item.panel.viz.type, item.panel.role === 'story');
    this.updatePanel(id, wasDefault ? { role: defaultRole(type, item?.panel.role === 'story') } : {}, { type });
  }

  // ---------- sections ----------
  addSection() {
    if (this.sections().length >= MAX_SECTIONS) return;
    this.sections.update((s) => [...s, { id: `s${Math.random().toString(36).slice(2, 8)}`, title: '' }]);
    this.record();
  }

  renameSection(id: string, title: string) {
    this.sections.update((s) => s.map((x) => (x.id === id ? { ...x, title } : x)));
    this.record(`s:${id}`);
  }

  /** Panels in a removed section move to the first section; nothing is lost. */
  removeSection(id: string) {
    const rest = this.sections().filter((s) => s.id !== id);
    if (!rest.length) return;
    this.sections.set(rest);
    this.items.update((list) => list.map((i) => (i.panel.section === id ? { ...i, panel: { ...i.panel, section: rest[0].id } } : i)));
    this.record();
  }

  toggleTeam(id: string, on: boolean) {
    if (on) this.teamIds.add(id);
    else this.teamIds.delete(id);
    this.record();
  }

  setSectionRepeat(id: string, filterId: string) {
    this.sections.update((s) => s.map((x) => (x.id === id ? { ...x, repeat: filterId || undefined } : x)));
    this.record(`s:${id}:repeat`);
  }

  /** Description, background and header links of a panel. */
  setPanelExtras(id: string, patch: { description?: string; transparent?: boolean; links?: PanelLink[] }) {
    this.updatePanel(id, patch);
  }

  toggleRole(id: string, on: boolean) {
    if (on) this.roleIds.add(id);
    else this.roleIds.delete(id);
    this.record();
  }

  save() {
    const d = this.dashboard();
    if (!d) return;
    const config: DashboardConfig = {
      schemaVersion: 2,
      sections: this.sections().map((s) => ({ id: s.id, title: s.title.trim() })),
      panels: this.items().map((i) => ({ ...i.panel, x: i.x, y: i.y, w: i.cols, h: i.rows })),
      filters: this.editFilters(),
      ...(this.editShowTime() && {
        time: { ...(this.timeConfig() ?? {}), timezone: this.editTimezone(), ...(this.editWeekStart() !== 'monday' ? { weekStart: this.editWeekStart() } : { weekStart: undefined }) },
      }),
      links: this.editLinks(),
    };
    this.saving.set(true);
    this.api.save(d.id, { title: this.title.trim(), description: this.description.trim(), config, version: d.version,
      // Who may view is sent only by folder admins; editors save without touching it.
      ...(d.canManage ? { roleIds: [...this.roleIds], teamIds: [...this.teamIds] } : {}) }).subscribe({
      next: (saved) => {
        this.dashboard.set(saved);
        this.saving.set(false);
        this.editing.set(false);
        this.error.set('');
        this.notice.set(this.t.instant('dashboards.saved'));
        this.refresh();
      },
      error: (e) => {
        this.saving.set(false);
        this.error.set(errorText(e));
      },
    });
  }

  deleteDashboard() {
    const d = this.dashboard();
    if (!d || !confirm(this.t.instant('dashboards.confirmDelete', { name: d.title }))) return;
    this.api.remove(d.id).subscribe({
      next: () => this.router.navigateByUrl('/dashboards'),
      error: (e) => this.error.set(errorText(e)),
    });
  }

  queryName(id?: string) {
    return this.savedQueries().find((q) => q.id === id)?.name ?? '';
  }
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Redraws an image at most IMAGE_MAX_PX wide, as WebP (or the original type where WebP is not supported). */
function shrink(dataUrl: string, type: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, IMAGE_MAX_PX / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL('image/webp', 0.85);
      resolve(out.startsWith('data:image/webp') ? out : canvas.toDataURL(type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.85));
    };
    img.onerror = () => reject(new Error('unreadable image'));
    img.src = dataUrl;
  });
}

/** The viewer's own time zone, as the browser reports it. Asia/Calcutta is the older name of Asia/Kolkata. */
function browserZone(): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (tz === 'Asia/Calcutta') return 'Asia/Kolkata';
  return isTimeZone(tz) ? tz : DEFAULT_TIME_ZONE;
}

function zoneList(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
  const known = intl.supportedValuesOf?.('timeZone') ?? [];
  return [...new Set(['Asia/Kolkata', 'UTC', ...known])];
}
