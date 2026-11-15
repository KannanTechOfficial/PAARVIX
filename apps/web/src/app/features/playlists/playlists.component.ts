/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { PLAYLIST_INTERVALS, type PlaylistItem, type PlaylistItemKind } from '@paarvix/shared';
import { AuthService } from '../../core/services/auth.service';
import { errorText } from '../../core/services/admin-api.service';
import { DashboardsApiService, type DashboardItem, type FolderItem } from '../../core/services/dashboards-api.service';
import { PlaylistsApiService, type PlaylistView } from '../../core/services/playlists-api.service';
import { IconComponent } from '../../core/ui/icon.component';

interface Draft { id: string | null; name: string; intervalSeconds: number; items: PlaylistItem[] }

/** "30 s", "2 min", "1 h": short enough for a select box. */
export function durationText(s: number, t: TranslateService): string {
  if (s % 3600 === 0) return t.instant('playlists.hours', { n: s / 3600 });
  if (s % 60 === 0) return t.instant('playlists.minutes', { n: s / 60 });
  return t.instant('playlists.seconds', { n: s });
}

/** The play address, for a TV's browser or to send to a colleague. They still sign in and see only what they may. */
export function playUrl(id: string): string {
  return new URL(`play/${encodeURIComponent(id)}`, document.baseURI).toString();
}

@Component({
  selector: 'pvx-playlists',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, TranslatePipe, IconComponent],
  template: `
    <div class="pvx-page">
      <header class="pvx-page-head">
        <div>
          <h1>{{ 'nav.playlists' | translate }}</h1>
          <p>{{ 'playlists.subtitle' | translate }}</p>
        </div>
        @if (canWrite()) {
          <div class="actions">
            <button type="button" class="pvx-btn primary" (click)="startNew()" [disabled]="!!draft()">
              <pvx-icon name="plus" [size]="18" />{{ 'playlists.new' | translate }}</button>
          </div>
        }
      </header>

      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }
      @if (notice()) { <p class="pvx-note ok" role="status">{{ notice() }}</p> }

      @if (draft(); as d) {
        <form class="pvx-panel editor" (ngSubmit)="save()" [attr.aria-label]="'playlists.editor' | translate">
          <div class="two">
            <label class="pvx-field"><span>{{ 'playlists.name' | translate }}</span>
              <input class="pvx-input" name="name" [ngModel]="d.name" (ngModelChange)="patch({ name: $event })" maxlength="80" required /></label>
            <label class="pvx-field"><span>{{ 'playlists.interval' | translate }}</span>
              <select class="pvx-select" name="interval" [ngModel]="d.intervalSeconds" (ngModelChange)="patch({ intervalSeconds: +$event })">
                @for (s of intervals; track s) { <option [ngValue]="s">{{ duration(s) }}</option> }
              </select></label>
          </div>

          <h2 class="sub">{{ 'playlists.items' | translate }}</h2>
          @if (!d.items.length) { <p class="hint">{{ 'playlists.noItems' | translate }}</p> }
          <ol class="items">
            @for (it of d.items; track $index; let i = $index, first = $first, last = $last) {
              <li class="item">
                <pvx-icon [name]="it.kind === 'dashboard' ? 'dashboards' : it.kind" [size]="18" />
                <span class="what"><small>{{ ('playlists.kind.' + it.kind) | translate }}</small>{{ itemLabel(it) }}</span>
                <label class="secs"><span class="pvx-sr-only">{{ 'playlists.itemTime' | translate: { name: itemLabel(it) } }}</span>
                  <select class="pvx-select" [name]="'secs' + i" [ngModel]="it.seconds ?? 0" (ngModelChange)="setSeconds(i, +$event)">
                    <option [ngValue]="0">{{ 'playlists.useInterval' | translate }}</option>
                    @for (s of intervals; track s) { <option [ngValue]="s">{{ duration(s) }}</option> }
                  </select></label>
                <button type="button" class="pvx-btn small ghost" (click)="move(i, -1)" [disabled]="first"
                  [attr.aria-label]="'playlists.moveUp' | translate: { name: itemLabel(it) }"><pvx-icon name="up" [size]="16" /></button>
                <button type="button" class="pvx-btn small ghost" (click)="move(i, 1)" [disabled]="last"
                  [attr.aria-label]="'playlists.moveDown' | translate: { name: itemLabel(it) }"><pvx-icon name="down" [size]="16" /></button>
                <button type="button" class="pvx-btn small ghost" (click)="removeItem(i)"
                  [attr.aria-label]="'playlists.removeItem' | translate: { name: itemLabel(it) }"><pvx-icon name="close" [size]="16" /></button>
              </li>
            }
          </ol>

          <fieldset class="add">
            <legend>{{ 'playlists.addItem' | translate }}</legend>
            <label class="pvx-field"><span>{{ 'playlists.addKind' | translate }}</span>
              <select class="pvx-select" name="addKind" [ngModel]="addKind()" (ngModelChange)="addKind.set($event); addValue.set('')">
                <option value="dashboard">{{ 'playlists.kind.dashboard' | translate }}</option>
                <option value="tag">{{ 'playlists.kind.tag' | translate }}</option>
                <option value="folder">{{ 'playlists.kind.folder' | translate }}</option>
              </select></label>
            <label class="pvx-field"><span>{{ 'playlists.addWhich' | translate }}</span>
              <select class="pvx-select" name="addValue" [ngModel]="addValue()" (ngModelChange)="addValue.set($event)">
                <option value="">{{ 'playlists.choose' | translate }}</option>
                @for (o of choices(); track o.value) { <option [value]="o.value">{{ o.label }}</option> }
              </select></label>
            <button type="button" class="pvx-btn" (click)="addItem()" [disabled]="!addValue()"><pvx-icon name="plus" [size]="16" />{{ 'playlists.add' | translate }}</button>
          </fieldset>

          <div class="row">
            <button class="pvx-btn primary" type="submit" [disabled]="!d.name.trim() || saving()">{{ 'common.save' | translate }}</button>
            <button class="pvx-btn ghost" type="button" (click)="draft.set(null)">{{ 'common.cancel' | translate }}</button>
          </div>
        </form>
      }

      @if (loaded() && !list().length && !draft()) {
        <div class="pvx-empty">
          <p>{{ 'playlists.empty' | translate }}</p>
          @if (canWrite()) { <button type="button" class="pvx-btn primary" (click)="startNew()">{{ 'playlists.new' | translate }}</button> }
        </div>
      }

      <ul class="list">
        @for (p of list(); track p.id) {
          <li class="pvx-panel card">
            <div class="info">
              <h2>{{ p.name }}</h2>
              <p>{{ 'playlists.summary' | translate: { n: p.itemCount, time: duration(p.intervalSeconds) } }}</p>
            </div>
            <div class="actions">
              <a class="pvx-btn primary" [routerLink]="['/play', p.id]" [attr.aria-label]="'playlists.playName' | translate: { name: p.name }">
                <pvx-icon name="play" [size]="18" />{{ 'playlists.play' | translate }}</a>
              <button type="button" class="pvx-btn" (click)="copyLink(p)" [attr.aria-label]="'playlists.copyLinkName' | translate: { name: p.name }">
                <pvx-icon name="copy" [size]="18" />{{ 'playlists.copyLink' | translate }}</button>
              @if (p.canEdit) {
                <button type="button" class="pvx-btn" (click)="edit(p)" [attr.aria-label]="'playlists.editName' | translate: { name: p.name }">{{ 'playlists.edit' | translate }}</button>
                <button type="button" class="pvx-btn ghost" (click)="remove(p)" [attr.aria-label]="'playlists.deleteName' | translate: { name: p.name }">
                  <pvx-icon name="close" [size]="18" /></button>
              }
            </div>
          </li>
        }
      </ul>
    </div>
  `,
  styles: [`
    .editor { display: grid; gap: 14px; margin-bottom: 20px; }
    .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .sub { font-size: 15px; margin: 4px 0 0; }
    .hint { color: var(--pvx-text-muted); margin: 0; }
    .items { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .item { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid var(--pvx-border); border-radius: 8px; flex-wrap: wrap; }
    .what { flex: 1 1 160px; display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
    .what small { color: var(--pvx-text-muted); font-size: 12px; }
    .secs select { min-width: 9em; }
    .add { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; border: 1px solid var(--pvx-border); border-radius: 8px; padding: 10px 12px; }
    .add .pvx-field { flex: 1 1 180px; margin: 0; }
    .row { display: flex; gap: 8px; }
    .list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .card { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .card h2 { margin: 0; font-size: 16px; }
    .card p { margin: 2px 0 0; color: var(--pvx-text-muted); }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  `],
})
export class PlaylistsComponent implements OnInit {
  private readonly api = inject(PlaylistsApiService);
  private readonly dashboardsApi = inject(DashboardsApiService);
  private readonly auth = inject(AuthService);
  private readonly t = inject(TranslateService);
  private readonly route = inject(ActivatedRoute);

  readonly intervals = PLAYLIST_INTERVALS;
  readonly list = signal<PlaylistView[]>([]);
  readonly loaded = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly saving = signal(false);
  readonly draft = signal<Draft | null>(null);
  readonly dashboards = signal<DashboardItem[]>([]);
  readonly folders = signal<FolderItem[]>([]);
  readonly addKind = signal<PlaylistItemKind>('dashboard');
  readonly addValue = signal('');
  readonly canWrite = computed(() => this.auth.can('dashboards:write') && !this.auth.user()?.locked);

  private readonly tags = computed(() => [...new Set(this.dashboards().flatMap((d) => d.tags ?? []))].sort());
  readonly choices = computed(() => {
    switch (this.addKind()) {
      case 'dashboard': return this.dashboards().filter((d) => !d.template).map((d) => ({ value: d.id, label: d.title }));
      case 'tag': return this.tags().map((t) => ({ value: t, label: `#${t}` }));
      default: return this.folders().map((f) => ({ value: f.id, label: this.folderPath(f) }));
    }
  });

  ngOnInit() {
    this.load();
    if (this.canWrite()) {
      this.dashboardsApi.list().subscribe({ next: (d) => this.dashboards.set(d), error: () => undefined });
      this.dashboardsApi.folders().subscribe({ next: (f) => this.folders.set(f), error: () => undefined });
      if (this.route.snapshot.queryParamMap.get('new')) this.startNew();
    }
  }

  private load() {
    this.api.list().subscribe({
      next: (l) => { this.list.set(l); this.loaded.set(true); },
      error: (e) => { this.error.set(errorText(e)); this.loaded.set(true); },
    });
  }

  duration(s: number) { return durationText(s, this.t); }

  private folderPath(f: FolderItem): string {
    const byId = new Map(this.folders().map((x) => [x.id, x]));
    const names: string[] = [];
    for (let c: FolderItem | undefined = f; c && names.length < 10; c = c.parentId ? byId.get(c.parentId) : undefined) names.unshift(c.name);
    return names.join(' / ');
  }

  itemLabel(it: PlaylistItem): string {
    if (it.kind === 'tag') return `#${it.value}`;
    if (it.kind === 'folder') {
      const f = this.folders().find((x) => x.id === it.value);
      return f ? this.folderPath(f) : this.t.instant('playlists.missing');
    }
    return this.dashboards().find((d) => d.id === it.value)?.title ?? this.t.instant('playlists.missing');
  }

  startNew() {
    this.notice.set('');
    this.draft.set({ id: null, name: '', intervalSeconds: 60, items: [] });
  }

  edit(p: PlaylistView) {
    this.notice.set('');
    this.draft.set({ id: p.id, name: p.name, intervalSeconds: p.intervalSeconds, items: [...(p.items ?? [])] });
  }

  patch(change: Partial<Draft>) { this.draft.update((d) => (d ? { ...d, ...change } : d)); }

  private setItems(fn: (items: PlaylistItem[]) => PlaylistItem[]) {
    this.draft.update((d) => (d ? { ...d, items: fn([...d.items]) } : d));
  }

  addItem() {
    const value = this.addValue();
    if (!value) return;
    this.setItems((items) => [...items, { kind: this.addKind(), value }]);
    this.addValue.set('');
  }

  removeItem(i: number) { this.setItems((items) => items.filter((_, j) => j !== i)); }

  move(i: number, step: number) {
    this.setItems((items) => {
      const j = i + step;
      if (j < 0 || j >= items.length) return items;
      [items[i], items[j]] = [items[j]!, items[i]!];
      return items;
    });
  }

  setSeconds(i: number, s: number) {
    this.setItems((items) => items.map((it, j) => {
      if (j !== i) return it;
      const { seconds: _drop, ...rest } = it;
      return s ? { ...rest, seconds: s } : rest;
    }));
  }

  save() {
    const d = this.draft();
    if (!d || !d.name.trim()) return;
    this.saving.set(true);
    this.error.set('');
    const body = { name: d.name, intervalSeconds: d.intervalSeconds, items: d.items };
    const req = d.id ? this.api.update(d.id, body) : this.api.create(body);
    req.subscribe({
      next: () => {
        this.saving.set(false);
        this.draft.set(null);
        this.notice.set(this.t.instant('playlists.saved'));
        this.load();
      },
      error: (e) => { this.saving.set(false); this.error.set(errorText(e)); },
    });
  }

  remove(p: PlaylistView) {
    if (!confirm(this.t.instant('playlists.confirmDelete', { name: p.name }))) return;
    this.api.remove(p.id).subscribe({ next: () => this.load(), error: (e) => this.error.set(errorText(e)) });
  }

  copyLink(p: PlaylistView) {
    const url = playUrl(p.id);
    navigator.clipboard?.writeText(url).then(
      () => this.notice.set(this.t.instant('playlists.linkCopied')),
      () => this.notice.set(url),
    ) ?? this.notice.set(url);
  }
}
