/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { type FilterValues, type PlaylistPlay, effectiveFilterValues, upgradeDashboardConfig } from '@paarvix/shared';
import { errorText } from '../../core/services/admin-api.service';
import { DashboardsApiService, type DashboardItem } from '../../core/services/dashboards-api.service';
import { PlaylistsApiService } from '../../core/services/playlists-api.service';
import { ThemeService } from '../../core/services/theme.service';
import { IconComponent } from '../../core/ui/icon.component';
import { DashboardCanvasComponent } from '../dashboards/viewer/dashboard-canvas.component';

/** Panels reload this often while a dashboard is on screen. */
const REFRESH_MS = 60_000;
/** The list is fetched again this often, so edits and new dashboards reach a wall screen without a reload. */
const RELOAD_MS = 5 * 60_000;

/**
 * Plays a playlist: each dashboard full screen in turn, with no menu. Every dashboard is fetched with the
 * viewer's own session, so the server's checks apply to each one; dashboards they may not open never arrive.
 * Keys: → or N next, ← or P back, Space pauses, Esc leaves.
 */
@Component({
  selector: 'pvx-playlist-play',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, IconComponent, DashboardCanvasComponent],
  host: { '[class.idle]': 'idle() && !paused()' },
  template: `
    <div class="play">
      <header class="bar" [class.hidden]="idle() && !paused()">
        <div class="ident">
          <span class="org">{{ playlist()?.name }}</span>
          <h1>{{ dashboard()?.title ?? slide()?.title }}</h1>
        </div>
        @if (slides().length) {
          <span class="pos pvx-num" aria-live="polite">{{ 'playlists.position' | translate: { n: index() + 1, total: slides().length } }}</span>
        }
        <div class="controls" role="toolbar" [attr.aria-label]="'playlists.controls' | translate">
          <button type="button" class="ctl" (click)="go(-1)" [disabled]="slides().length < 2" [attr.aria-label]="'playlists.prev' | translate" aria-keyshortcuts="ArrowLeft">
            <pvx-icon name="back" [size]="20" /></button>
          <button type="button" class="ctl" (click)="togglePause()" [attr.aria-pressed]="paused()" aria-keyshortcuts="Space"
            [attr.aria-label]="(paused() ? 'playlists.resume' : 'playlists.pause') | translate">
            <pvx-icon [name]="paused() ? 'play' : 'pause'" [size]="20" /></button>
          <button type="button" class="ctl next" (click)="go(1)" [disabled]="slides().length < 2" [attr.aria-label]="'playlists.next' | translate" aria-keyshortcuts="ArrowRight">
            <pvx-icon name="back" [size]="20" /></button>
          <button type="button" class="ctl" (click)="fullscreen()" [attr.aria-label]="'dashboards.tvFullscreen' | translate"><pvx-icon name="tv" [size]="20" /></button>
          <button type="button" class="ctl" (click)="exit()" [attr.aria-label]="'playlists.exit' | translate" aria-keyshortcuts="Escape"><pvx-icon name="close" [size]="20" /></button>
        </div>
      </header>
      <div class="progress" role="progressbar" [attr.aria-label]="'playlists.progress' | translate" aria-valuemin="0" aria-valuemax="100"
        [attr.aria-valuenow]="Math.round(progress() * 100)"><span [style.transform]="'scaleX(' + progress() + ')'"></span></div>

      <main class="stage">
        @if (error()) {
          <p class="message" role="alert">{{ error() }}</p>
        } @else if (playlist() && !slides().length) {
          <p class="message">{{ 'playlists.nothingToPlay' | translate }}</p>
        } @else if (dashboard(); as d) {
          @if (d.config?.panels?.length) {
            <pvx-dashboard-canvas [dashboardId]="d.id" [config]="d.config" [refreshKey]="refreshKey()" [filters]="filters()" />
          } @else {
            <p class="message">{{ 'dashboards.emptyView' | translate }}</p>
          }
        } @else {
          <p class="message">{{ 'common.loading' | translate }}</p>
        }
      </main>
      @if (paused()) { <p class="paused" role="status">{{ 'playlists.paused' | translate }}</p> }
    </div>
  `,
  styles: [`
    :host { display: block; min-height: 100dvh; background: var(--pvx-bg); color: var(--pvx-text); }
    :host(.idle) { cursor: none; }
    .play { min-height: 100dvh; display: flex; flex-direction: column; }
    .bar { display: flex; align-items: center; gap: 16px; padding: clamp(8px, 1.4vh, 24px) clamp(16px, 2vw, 48px); flex-wrap: wrap; transition: opacity .3s; }
    .bar.hidden { opacity: 0; }
    .bar:focus-within { opacity: 1; }
    .ident { flex: 1 1 200px; min-width: 0; }
    .org { display: block; font-size: clamp(13px, 1vw + 6px, 28px); color: var(--pvx-text-muted); }
    h1 { margin: 0; font-size: clamp(18px, 1.4vw + 8px, 48px); overflow-wrap: anywhere; }
    .pos { color: var(--pvx-text-muted); font-size: clamp(13px, .8vw + 6px, 26px); }
    .controls { display: flex; gap: 6px; }
    .ctl { display: inline-flex; align-items: center; justify-content: center; width: clamp(40px, 2.4vw, 64px); height: clamp(40px, 2.4vw, 64px);
      border-radius: 10px; border: 1px solid var(--pvx-border); background: var(--pvx-bg-card); color: var(--pvx-text); cursor: pointer; }
    .ctl:disabled { opacity: .4; cursor: default; }
    .ctl:focus-visible { outline: 3px solid var(--pvx-primary); outline-offset: 2px; }
    .ctl.next pvx-icon { transform: scaleX(-1); }
    .progress { height: 4px; background: var(--pvx-border); }
    .progress span { display: block; height: 100%; background: var(--pvx-primary); transform-origin: left; }
    .stage { flex: 1; padding: clamp(8px, 1.4vh, 32px) clamp(12px, 2vw, 48px); min-width: 0; }
    .message { font-size: clamp(16px, 1vw + 8px, 32px); color: var(--pvx-text-muted); text-align: center; margin-top: 20vh; }
    .paused { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); margin: 0; padding: 6px 14px; border-radius: 999px;
      background: var(--pvx-bg-card); border: 1px solid var(--pvx-border); }
    @media (prefers-reduced-motion: reduce) { .bar { transition: none; } }
  `],
})
export class PlaylistPlayComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(PlaylistsApiService);
  private readonly dashboards = inject(DashboardsApiService);
  readonly theme = inject(ThemeService);
  readonly Math = Math;

  readonly playlist = signal<PlaylistPlay | null>(null);
  readonly dashboard = signal<DashboardItem | null>(null);
  readonly error = signal('');
  readonly index = signal(0);
  readonly paused = signal(false);
  readonly idle = signal(false);
  readonly progress = signal(0);
  readonly refreshKey = signal(0);

  readonly slides = computed(() => this.playlist()?.slides ?? []);
  readonly slide = computed(() => this.slides()[this.index()] ?? null);
  /** Filters at their defaults, plus the dashboard's own default time range when it has a picker. */
  readonly filters = computed<FilterValues>(() => {
    const cfg = this.dashboard()?.config;
    const up = upgradeDashboardConfig(cfg);
    const values = effectiveFilterValues(up.filters, {});
    const t = cfg?.time?.default;
    return t ? { ...values, $time: [t] } : values;
  });

  private id = '';
  private elapsed = 0;
  private last = Date.now();
  private timers: ReturnType<typeof setInterval>[] = [];
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private wake: { release(): Promise<void> } | null = null;

  ngOnInit() {
    this.id = this.route.snapshot.paramMap.get('id') ?? '';
    this.fetch(true);
    this.timers.push(setInterval(() => this.tick(), 250));
    this.timers.push(setInterval(() => this.refreshKey.update((k) => k + 1), REFRESH_MS));
    this.timers.push(setInterval(() => this.fetch(false), RELOAD_MS));
    void this.keepAwake();
    document.addEventListener('visibilitychange', this.onVisible);
    this.wakeUp();
  }

  ngOnDestroy() {
    this.timers.forEach(clearInterval);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    document.removeEventListener('visibilitychange', this.onVisible);
    void this.wake?.release().catch(() => undefined);
  }

  private fetch(first: boolean) {
    this.api.play(this.id).subscribe({
      next: (p) => {
        const current = this.slide()?.dashboardId;
        this.playlist.set(p);
        this.error.set('');
        // Stay on the same dashboard when the list changes under us, if it is still there.
        const keep = current ? p.slides.findIndex((s) => s.dashboardId === current) : -1;
        if (first || keep < 0) this.show(Math.min(this.index(), Math.max(0, p.slides.length - 1)));
        else this.index.set(keep);
      },
      error: (e) => { if (first) this.error.set(errorText(e)); }, // later failures keep the wall showing what it has
    });
  }

  private show(i: number) {
    this.index.set(i);
    this.elapsed = 0;
    this.last = Date.now();
    this.progress.set(0);
    const s = this.slides()[i];
    if (!s) { this.dashboard.set(null); return; }
    this.dashboards.get(s.dashboardId).subscribe({
      next: (d) => { if (this.slide()?.dashboardId === d.id) this.dashboard.set(d); },
      // Removed or no longer allowed since the list was fetched: move on rather than stop the wall.
      error: () => { if (this.slides().length > 1) this.go(1); else this.dashboard.set(null); },
    });
  }

  private tick() {
    const now = Date.now();
    if (!this.paused()) this.elapsed += now - this.last;
    this.last = now;
    const s = this.slide();
    if (!s) return;
    const total = s.seconds * 1000;
    this.progress.set(Math.min(1, this.elapsed / total));
    if (this.elapsed >= total && this.slides().length > 1) this.go(1);
    else if (this.elapsed >= total) { this.elapsed = 0; this.refreshKey.update((k) => k + 1); } // one dashboard: just refresh it
  }

  go(step: number) {
    const n = this.slides().length;
    if (!n) return;
    this.show((this.index() + step + n) % n);
  }

  togglePause() { this.paused.update((p) => !p); }

  exit() {
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
    void this.router.navigate(['/playlists']);
  }

  fullscreen() {
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent) {
    this.wakeUp();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target as HTMLElement | null;
    const onButton = el?.tagName === 'BUTTON';
    switch (e.key) {
      case 'ArrowRight': case 'n': case 'N': e.preventDefault(); this.go(1); break;
      case 'ArrowLeft': case 'p': case 'P': e.preventDefault(); this.go(-1); break;
      case ' ': case 'k': case 'K': if (!onButton) { e.preventDefault(); this.togglePause(); } break;
      case 'Escape': this.exit(); break;
    }
  }

  /** The bar and the pointer fade away when nobody is touching the screen. */
  @HostListener('document:mousemove')
  @HostListener('document:touchstart')
  wakeUp() {
    this.idle.set(false);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.idle.set(true), 3000);
  }

  private async keepAwake() {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } };
      this.wake = (await nav.wakeLock?.request('screen')) ?? null;
    } catch {
      /* not supported or not allowed */
    }
  }

  private readonly onVisible = () => {
    if (document.visibilityState === 'visible') void this.keepAwake();
  };
}
