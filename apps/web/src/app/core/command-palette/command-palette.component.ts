/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnInit, computed, inject, output, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService } from '../services/auth.service';
import { ThemeService } from '../services/theme.service';
import { LanguageService } from '../services/language.service';
import { DashboardsApiService, dashboardRoute } from '../services/dashboards-api.service';
import { PlaylistsApiService } from '../services/playlists-api.service';
import { QueriesApiService } from '../../features/queries/queries-api.service';
import { IconComponent } from '../ui/icon.component';
import { folderPath } from '../../features/dashboards/browse';
import { ADMIN, WORKSPACE } from '../layout/nav';

interface Command {
  id: string;
  /** Shown, and searched. */
  label: string;
  /** Group heading. */
  group: string;
  icon: string;
  /** Extra words that also match, for example the data source of a query. */
  hint?: string;
  run: () => void;
}

/**
 * Scores how well a query matches a label: every typed letter must appear in order. Matches at word
 * starts and in a row score higher, so "cfd" finds "College fee dues" before "Clear field data".
 * Returns -1 for no match.
 */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, '');
  const t = text.toLowerCase();
  if (!q) return 0;
  let score = 0, ti = 0, run = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    const wordStart = found === 0 || /[\s\-_/·.]/.test(t[found - 1]);
    run = found === ti ? run + 1 : 0;
    score += 1 + (wordStart ? 6 : 0) + run * 3 - Math.min(found - ti, 6) * 0.5;
    ti = found + 1;
  }
  if (t.startsWith(q)) score += 10;
  return score - t.length * 0.02;
}

const MAX_SHOWN = 50;

/** Ctrl/Cmd+K: go anywhere and do common things from the keyboard. Shows only what this person may do. */
@Component({
  selector: 'pvx-command-palette',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, IconComponent],
  template: `
    <div class="scrim" (click)="close.emit()" aria-hidden="true"></div>
    <div class="palette" role="dialog" aria-modal="true" [attr.aria-label]="'palette.title' | translate" (keydown)="onKey($event)">
      <div class="search">
        <pvx-icon name="queries" [size]="18" />
        <input #box type="text" role="combobox" aria-autocomplete="list" aria-controls="pvx-palette-list" [attr.aria-expanded]="true"
          [attr.aria-activedescendant]="shown().length ? 'pvx-cmd-' + active() : null"
          [attr.aria-label]="'palette.placeholder' | translate" [placeholder]="'palette.placeholder' | translate"
          [value]="query()" (input)="setQuery($any($event.target).value)" autocomplete="off" spellcheck="false" />
        <kbd>Esc</kbd>
      </div>
      <ul id="pvx-palette-list" role="listbox" [attr.aria-label]="'palette.results' | translate">
        @for (c of shown(); track c.id; let i = $index) {
          @if (i === 0 || shown()[i - 1].group !== c.group) {
            <li class="group" role="presentation">{{ c.group }}</li>
          }
          <li [id]="'pvx-cmd-' + i" role="option" class="item" [class.active]="i === active()" [attr.aria-selected]="i === active()"
            (click)="runAt(i)" (mousemove)="active.set(i)">
            <pvx-icon [name]="c.icon" [size]="16" />
            <span class="label">{{ c.label }}</span>
            @if (c.hint) { <span class="hint">{{ c.hint }}</span> }
          </li>
        } @empty {
          <li class="empty" role="presentation">{{ 'palette.none' | translate }}</li>
        }
      </ul>
      <p class="keys" aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> {{ 'palette.move' | translate }} · <kbd>Enter</kbd> {{ 'palette.open' | translate }}</p>
      <p class="pvx-sr-only" role="status" aria-live="polite">{{ 'palette.count' | translate: { count: shown().length } }}</p>
    </div>
  `,
  styles: [`
    :host { position: fixed; inset: 0; z-index: 100; display: flex; justify-content: center; align-items: flex-start; padding: 12vh 16px 16px; }
    .scrim { position: absolute; inset: 0; background: rgba(6,8,13,.45); backdrop-filter: blur(2px); }
    .palette { position: relative; width: min(640px, 100%); max-height: 70vh; display: flex; flex-direction: column; background: var(--pvx-bg-card);
      color: var(--pvx-text); border: 1px solid var(--pvx-border); border-radius: 14px; box-shadow: var(--pvx-shadow-lg); overflow: hidden; }
    .search { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-bottom: 1px solid var(--pvx-border); color: var(--pvx-text-muted); }
    input { flex: 1; border: 0; background: none; color: var(--pvx-text); font: 400 16px var(--pvx-font-ui); outline: none; min-width: 0; }
    .search:focus-within { box-shadow: inset 0 -2px 0 var(--pvx-primary, #1E3A8A); }
    kbd { font: 500 11px var(--pvx-font-mono, monospace); padding: 2px 6px; border: 1px solid var(--pvx-border); border-radius: 5px; color: var(--pvx-text-muted); }
    ul { list-style: none; margin: 0; padding: 6px; overflow-y: auto; }
    .group { font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--pvx-text-muted); padding: 10px 10px 4px; }
    .item { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: 8px; cursor: pointer; font-size: 14px; }
    .item pvx-icon { color: var(--pvx-text-muted); }
    .item.active { background: var(--pvx-bg-sunken); outline: 2px solid var(--pvx-primary, #1E3A8A); outline-offset: -2px; }
    .label { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hint { font-size: 12px; color: var(--pvx-text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 40%; }
    .empty { padding: 20px; text-align: center; color: var(--pvx-text-muted); }
    .keys { margin: 0; padding: 8px 14px; border-top: 1px solid var(--pvx-border); font-size: 12px; color: var(--pvx-text-muted); display: flex; gap: 4px; align-items: center; }
    @media (max-width: 600px) { :host { padding-top: 16px; } .keys { display: none; } }
  `],
})
export class CommandPaletteComponent implements OnInit, AfterViewInit {
  readonly close = output<void>();
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly theme = inject(ThemeService);
  private readonly language = inject(LanguageService);
  private readonly dashboards = inject(DashboardsApiService);
  private readonly playlists = inject(PlaylistsApiService);
  private readonly queries = inject(QueriesApiService);
  private readonly t = inject(TranslateService);
  private returnFocus: HTMLElement | null = null;

  readonly query = signal('');
  readonly active = signal(0);
  private readonly dynamic = signal<Command[]>([]);

  private go(path: string, queryParams?: Record<string, string>) {
    return () => void this.router.navigate([path], { queryParams });
  }

  private readonly fixed = computed<Command[]>(() => {
    const tr = (k: string, p?: object) => this.t.instant(k, p);
    const list: Command[] = [];
    const actions = tr('palette.groupActions');
    if (this.auth.can('dashboards:write')) list.push({ id: 'new-dashboard', label: tr('palette.newDashboard'), group: actions, icon: 'plus', run: this.go('/dashboards', { new: '1' }) });
    if (this.auth.can('dashboards:write')) list.push({ id: 'new-playlist', label: tr('palette.newPlaylist'), group: actions, icon: 'plus', run: this.go('/playlists', { new: '1' }) });
    // On a dashboard: freeze what it shows now.
    const onDashboard = /^\/d\/[^/?#]+/.exec(this.router.url)?.[0];
    if (onDashboard && this.auth.can('dashboards:read')) {
      list.push({ id: 'take-snapshot', label: tr('palette.takeSnapshot'), group: actions, icon: 'lock', run: () => void this.router.navigate([onDashboard], { queryParams: { snapshot: '1' }, queryParamsHandling: 'merge' }) });
    }
    if (this.auth.can('dashboards:write')) list.push({ id: 'import-dashboard', label: tr('palette.importDashboard'), group: actions, icon: 'up', run: this.go('/dashboards/import') });
    if (this.auth.can('teams:write')) list.push({ id: 'new-team', label: tr('palette.newTeam'), group: actions, icon: 'plus', run: this.go('/admin/teams') });
    if (this.auth.can('datasources:query')) list.push({ id: 'new-query', label: tr('palette.newQuery'), group: actions, icon: 'plus', run: this.go('/queries', { new: '1' }) });
    list.push({
      id: 'theme', label: tr(this.theme.theme() === 'dark' ? 'palette.themeLight' : 'palette.themeDark'), group: actions,
      icon: this.theme.theme() === 'dark' ? 'sun' : 'moon', run: () => this.theme.toggle(),
    });
    list.push({ id: 'lang-en', label: tr('palette.langEn'), group: actions, icon: 'settings', hint: 'English', run: () => this.language.use('en') });
    list.push({ id: 'lang-ta', label: tr('palette.langTa'), group: actions, icon: 'settings', hint: 'தமிழ்', run: () => this.language.use('ta') });
    const pages = tr('palette.groupPages');
    for (const item of [...WORKSPACE, ...ADMIN]) {
      if (this.auth.can(item.permission)) list.push({ id: `page-${item.path}`, label: tr(item.label), group: pages, icon: item.icon, run: this.go(item.path) });
    }
    list.push({ id: 'page-account', label: tr('account.title'), group: pages, icon: 'users', run: this.go('/account') });
    list.push({ id: 'api-tokens', label: tr('palette.apiTokens'), group: actions, icon: 'lock', run: () => void this.router.navigate(['/account'], { fragment: 'api-tokens' }) });
    list.push({ id: 'api-docs', label: tr('palette.apiDocs'), group: actions, icon: 'up', run: () => void window.open('/api/docs', '_blank', 'noopener') });
    return list;
  });

  private readonly all = computed(() => [...this.fixed(), ...this.dynamic()]);

  /** Empty query: actions and pages first. Typing: best matches across everything, grouped. */
  readonly shown = computed<Command[]>(() => {
    const q = this.query().trim();
    if (!q) return this.all().slice(0, MAX_SHOWN);
    const scored = this.all()
      .map((c) => ({ c, s: Math.max(fuzzyScore(q, c.label), c.hint ? fuzzyScore(q, c.hint) - 4 : -1) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, MAX_SHOWN);
    // Keep each group together, groups ordered by their best match.
    const order: string[] = [];
    for (const x of scored) if (!order.includes(x.c.group)) order.push(x.c.group);
    return order.flatMap((g) => scored.filter((x) => x.c.group === g).map((x) => x.c));
  });

  ngOnInit() {
    this.returnFocus = document.activeElement as HTMLElement | null;
    const tr = (k: string) => this.t.instant(k);
    // Lists come from the server, which returns only what this person may open.
    if (this.auth.can('dashboards:read')) {
      this.dashboards.list().subscribe({
        next: (list) => this.dynamic.update((d) => [...d, ...list.map((x) => ({
          id: `d-${x.id}`, label: x.title, hint: x.tags?.length ? x.tags.join(', ') : undefined, group: tr('palette.groupDashboards'), icon: 'dashboards',
          run: this.go(dashboardRoute(x)),
        }))].concat(this.tagCommands(list.flatMap((x) => x.tags ?? [])))),
        error: () => undefined,
      });
      this.dashboards.folders().subscribe({
        next: (list) => this.dynamic.update((d) => [...d, ...list.map((f) => ({
          id: `f-${f.id}`, label: folderPath(f.id, list), group: tr('palette.groupFolders'), icon: 'folder',
          run: this.go('/dashboards', { folder: f.id }),
        }))]),
        error: () => undefined,
      });
      this.playlists.list().subscribe({
        next: (list) => this.dynamic.update((d) => [...d, ...list.map((p) => ({
          id: `p-${p.id}`, label: this.t.instant('palette.playPlaylist', { name: p.name }), group: tr('palette.groupPlaylists'), icon: 'play',
          run: this.go(`/play/${p.id}`),
        }))]),
        error: () => undefined,
      });
      this.dynamic.update((d) => [...d, {
        id: 'starred', label: tr('palette.starred'), group: tr('palette.groupFolders'), icon: 'star', run: this.go('/dashboards', { starred: '1' }),
      }]);
    }
    if (this.auth.can('datasources:query')) {
      this.queries.saved().subscribe({
        next: (list) => this.dynamic.update((d) => [...d, ...list.map((q) => ({
          id: `q-${q.id}`, label: q.name, hint: q.datasource?.name, group: tr('palette.groupQueries'), icon: 'queries', run: this.go('/queries', { open: q.id }),
        }))]),
        error: () => undefined,
      });
    }
  }

  /** One "Tag: exams" entry per tag in use, opening the dashboard list filtered by it. */
  private tagCommands(tags: string[]): Command[] {
    const group = this.t.instant('palette.groupTags');
    return [...new Set(tags)].sort().map((tag) => ({
      id: `t-${tag}`, label: this.t.instant('palette.tag', { tag }), hint: `#${tag}`, group, icon: 'tag', run: this.go('/dashboards', { tag }),
    }));
  }

  ngAfterViewInit() {
    this.box()?.nativeElement.focus();
  }

  setQuery(v: string) {
    this.query.set(v);
    this.active.set(0);
  }

  runAt(i: number) {
    const c = this.shown()[i];
    if (!c) return;
    this.close.emit();
    c.run();
  }

  onKey(e: KeyboardEvent) {
    const n = this.shown().length;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close.emit();
      this.returnFocus?.focus?.();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (n) this.active.set((this.active() + 1) % n);
      this.scrollActive();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (n) this.active.set((this.active() - 1 + n) % n);
      this.scrollActive();
    } else if (e.key === 'Home' && n) {
      this.active.set(0);
    } else if (e.key === 'End' && n) {
      this.active.set(n - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      this.runAt(this.active());
    } else if (e.key === 'Tab') {
      // Focus stays in the dialog: the search box is its only stop.
      e.preventDefault();
    }
  }

  private scrollActive() {
    queueMicrotask(() => document.getElementById(`pvx-cmd-${this.active()}`)?.scrollIntoView({ block: 'nearest' }));
  }
}
