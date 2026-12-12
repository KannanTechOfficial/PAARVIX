/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../core/services/auth.service';
import { FOLDER_LEVELS, type FolderLevel, type GrantKind } from '@paarvix/shared';
import { AdminApiService, type PersonRef, type Role, errorText } from '../../core/services/admin-api.service';
import { DashboardsApiService, type DashboardItem, type FolderItem, type NamedGrant, dashboardRoute } from '../../core/services/dashboards-api.service';
import { IconComponent } from '../../core/ui/icon.component';
import { downloadDashboardFile } from './io/dashboard-file';
import { type FolderRow, folderPath, folderRows, parseTags, tagCounts } from './browse';

/** Which part of the list is open: everything, starred, the top level, or one folder. */
type Place = 'all' | 'starred' | 'root' | string;

@Component({
  selector: 'pvx-dashboards',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, NgTemplateOutlet, RouterLink, TranslatePipe, IconComponent],
  template: `
    <div class="pvx-page">
      <header class="pvx-page-head">
        <div>
          <h1>{{ 'nav.dashboards' | translate }}</h1>
          <p>{{ 'dashboards.subtitle' | translate }}</p>
        </div>
        @if (canWrite()) {
          <div class="actions">
            <a class="pvx-btn" routerLink="/templates">{{ 'dashboard.tryTemplate' | translate }}</a>
            <a class="pvx-btn" routerLink="/dashboards/import"><pvx-icon name="up" [size]="18" />{{ 'dashboardIo.importButton' | translate }}</a>
            @if (items().length) {
              <button type="button" class="pvx-btn" (click)="exportAll()" [disabled]="exporting()">
                <pvx-icon name="down" [size]="18" />{{ 'dashboardIo.exportAll' | translate }}</button>
            }
          </div>
        }
        @if (canCreate()) {
          <div class="actions">
            <button type="button" class="pvx-btn" (click)="startFolder()" [disabled]="folderForm()">
              <pvx-icon name="folder" [size]="18" />{{ 'browse.newFolder' | translate }}</button>
            <button type="button" class="pvx-btn primary" (click)="startCreate()" [disabled]="creating()">
              <pvx-icon name="plus" [size]="18" />{{ 'dashboard.create' | translate }}</button>
          </div>
        }
      </header>

      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }

      @if (creating()) {
        <form class="pvx-panel create" (ngSubmit)="create()">
          <label class="pvx-field"><span>{{ 'dashboards.title' | translate }}</span>
            <input class="pvx-input" name="title" [(ngModel)]="newTitle" maxlength="120" required minlength="2" /></label>
          <div class="two">
            <label class="pvx-field"><span>{{ 'browse.folder' | translate }}</span>
              <select class="pvx-select" name="folder" [(ngModel)]="newFolder">
                @if (canWrite()) { <option value="">{{ 'browse.topLevel' | translate }}</option> }
                @for (f of editRows(); track f.id) { <option [value]="f.id">{{ f.indent }}{{ f.name }}</option> }
              </select></label>
            <label class="pvx-field"><span>{{ 'browse.tags' | translate }}</span>
              <input class="pvx-input" name="tags" [(ngModel)]="newTags" maxlength="300" [placeholder]="'browse.tagsPlaceholder' | translate" /></label>
          </div>
          @if (adminIn(newFolder) && roles().length) {
            <fieldset>
              <legend>{{ 'dashboards.whoCanView' | translate }}</legend>
              <div class="roles">
                @for (r of roles(); track r.id) {
                  <label class="pvx-check"><input type="checkbox" [checked]="newRoles.has(r.id)" (change)="toggle(newRoles, r.id, $any($event.target).checked)" />
                    <span>{{ r.name }}</span></label>
                }
              </div>
              <small>{{ 'dashboards.whoHint' | translate }}</small>
            </fieldset>
          }
          <div class="row">
            <button class="pvx-btn primary" type="submit" [disabled]="newTitle.trim().length < 2">{{ 'dashboards.createAndEdit' | translate }}</button>
            <button class="pvx-btn ghost" type="button" (click)="creating.set(false)">{{ 'common.cancel' | translate }}</button>
          </div>
        </form>
      }

      @if (folderForm(); as ff) {
        <form class="pvx-panel create" (ngSubmit)="saveFolder()">
          <h2>{{ (ff.id ? 'browse.editFolder' : 'browse.newFolder') | translate }}</h2>
          <div class="two">
            <label class="pvx-field"><span>{{ 'browse.folderName' | translate }}</span>
              <input class="pvx-input" name="fname" [(ngModel)]="folderName" maxlength="80" required /></label>
            <label class="pvx-field"><span>{{ 'browse.insideFolder' | translate }}</span>
              <select class="pvx-select" name="fparent" [(ngModel)]="folderParent">
                @if (canWrite()) { <option value="">{{ 'browse.topLevel' | translate }}</option> }
                @for (f of parentChoices(); track f.id) { <option [value]="f.id">{{ f.indent }}{{ f.name }}</option> }
              </select></label>
          </div>
          @if (ff.id ? currentAccess(ff.id) === 'admin' : adminIn(folderParent)) {
            <fieldset>
              <legend>{{ 'browse.folderWho' | translate }}</legend>
              <small>{{ 'teams.levelsHint' | translate }}</small>
              <ul class="grants">
                @for (g of grants(); track g.kind + g.id; let i = $index) {
                  <li>
                    <span class="who"><span class="pvx-tag">{{ 'teams.kind.' + g.kind | translate }}</span> <strong>{{ g.name }}</strong>
                      @if (g.detail) { <span class="muted">{{ g.detail }}</span> }</span>
                    <label><span class="pvx-sr-only">{{ 'teams.levelFor' | translate: { name: g.name } }}</span>
                      <select class="pvx-select" [name]="'lvl' + i" [ngModel]="g.level" (ngModelChange)="setLevel(i, $event)">
                        @for (l of levels; track l) { <option [value]="l">{{ 'teams.level.' + l | translate }}</option> }
                      </select></label>
                    <button type="button" class="pvx-btn small ghost" (click)="removeGrant(i)">{{ 'teams.removeGrant' | translate }}</button>
                  </li>
                } @empty { <li class="muted">{{ 'teams.noGrants' | translate }}</li> }
              </ul>
              <div class="two add-grant">
                <label class="pvx-field"><span>{{ 'teams.grantKind' | translate }}</span>
                  <select class="pvx-select" name="gkind" [(ngModel)]="grantKind" (ngModelChange)="grantId = ''">
                    @if (roles().length) { <option value="role">{{ 'teams.kind.role' | translate }}</option> }
                    <option value="team">{{ 'teams.kind.team' | translate }}</option>
                    <option value="user">{{ 'teams.kind.user' | translate }}</option>
                  </select></label>
                @if (grantKind === 'user') {
                  <label class="pvx-field"><span>{{ 'teams.findPerson' | translate }}</span>
                    <input class="pvx-input" type="search" name="gq" [(ngModel)]="personQuery" (ngModelChange)="findPeople($event)" maxlength="100" [placeholder]="'teams.findHint' | translate" /></label>
                }
                <label class="pvx-field"><span>{{ 'teams.grantWho' | translate }}</span>
                  <select class="pvx-select" name="gid" [(ngModel)]="grantId">
                    <option value="">—</option>
                    @if (grantKind === 'role') { @for (r of roles(); track r.id) { <option [value]="r.id">{{ r.name }}</option> } }
                    @if (grantKind === 'team') { @for (t of teams(); track t.id) { <option [value]="t.id">{{ t.name }}</option> } }
                    @if (grantKind === 'user') { @for (p of people(); track p.id) { <option [value]="p.id">{{ p.name }} ({{ p.email }})</option> } }
                  </select></label>
                <label class="pvx-field"><span>{{ 'teams.grantLevel' | translate }}</span>
                  <select class="pvx-select" name="glevel" [(ngModel)]="grantLevel">
                    @for (l of levels; track l) { <option [value]="l">{{ 'teams.level.' + l | translate }}</option> }
                  </select></label>
              </div>
              <button type="button" class="pvx-btn small" [disabled]="!grantId" (click)="addGrant()">{{ 'teams.addGrant' | translate }}</button>
            </fieldset>
          }
          <div class="row">
            <button class="pvx-btn primary" type="submit" [disabled]="!folderName.trim()">{{ 'common.save' | translate }}</button>
            <button class="pvx-btn ghost" type="button" (click)="folderForm.set(null)">{{ 'common.cancel' | translate }}</button>
          </div>
        </form>
      }

      @if (deleting(); as del) {
        <form class="pvx-panel create" (ngSubmit)="confirmDelete()" role="alertdialog" aria-labelledby="pvx-del-title">
          <h2 id="pvx-del-title">{{ 'browse.deleteFolderTitle' | translate: { name: del.name } }}</h2>
          @if (isEmpty(del)) {
            <p>{{ 'browse.deleteEmpty' | translate }}</p>
          } @else {
            <label class="pvx-field"><span>{{ 'browse.moveContentsTo' | translate }}</span>
              <select class="pvx-select" name="moveTo" [(ngModel)]="moveTo">
                @if (canWrite()) { <option value="root">{{ 'browse.topLevel' | translate }}</option> }
                @for (f of moveChoices(); track f.id) { <option [value]="f.id">{{ f.indent }}{{ f.name }}</option> }
              </select></label>
            <small>{{ 'browse.deleteKeeps' | translate }}</small>
          }
          <div class="row">
            <button class="pvx-btn danger" type="submit">{{ 'browse.deleteFolder' | translate }}</button>
            <button class="pvx-btn ghost" type="button" (click)="deleting.set(null)">{{ 'common.cancel' | translate }}</button>
          </div>
        </form>
      }

      <div class="layout">
        <nav class="tree pvx-panel" [attr.aria-label]="'browse.folders' | translate">
          <ul>
            <li><button type="button" [class.on]="place() === 'all'" [attr.aria-current]="place() === 'all' ? 'page' : null" (click)="go('all')">
              <pvx-icon name="dashboards" [size]="16" /><span>{{ 'browse.all' | translate }}</span><span class="n">{{ items().length }}</span></button></li>
            <li><button type="button" [class.on]="place() === 'starred'" [attr.aria-current]="place() === 'starred' ? 'page' : null" (click)="go('starred')">
              <pvx-icon name="star" [size]="16" /><span>{{ 'browse.starred' | translate }}</span><span class="n">{{ starred().length }}</span></button></li>
            @if (rows().length) {
              <li><button type="button" [class.on]="place() === 'root'" [attr.aria-current]="place() === 'root' ? 'page' : null" (click)="go('root')">
                <pvx-icon name="folder" [size]="16" /><span>{{ 'browse.topLevel' | translate }}</span></button></li>
            }
            @for (f of rows(); track f.id) {
              <li><button type="button" [class.on]="place() === f.id" [attr.aria-current]="place() === f.id ? 'page' : null" (click)="go(f.id)"
                [style.padding-left.px]="10 + f.depth * 14">
                <pvx-icon name="folder" [size]="16" /><span>{{ f.name }}</span><span class="n">{{ f.dashboardCount }}</span></button></li>
            }
          </ul>
        </nav>

        <section class="main" [attr.aria-label]="heading()">
          <div class="tools">
            <label class="search">
              <span class="pvx-sr-only">{{ 'browse.search' | translate }}</span>
              <pvx-icon name="queries" [size]="16" />
              <input class="pvx-input" type="search" [ngModel]="query()" (ngModelChange)="setQuery($event)" maxlength="100"
                [placeholder]="'browse.searchPlaceholder' | translate" />
            </label>
          </div>
          @if (tags().length) {
            <div class="chips" role="group" [attr.aria-label]="'browse.filterByTag' | translate">
              @for (t of tags(); track t.tag) {
                <button type="button" class="chip" [class.on]="tag() === t.tag" [attr.aria-pressed]="tag() === t.tag" (click)="setTag(tag() === t.tag ? '' : t.tag)">
                  <pvx-icon name="tag" [size]="13" />{{ t.tag }} <span class="n">{{ t.count }}</span></button>
              }
            </div>
          }

          @if (place() !== 'all' && place() !== 'starred') {
            <div class="crumbs">
              <h2>{{ heading() }}</h2>
              @if (currentFolder(); as cf) {
                @if (cf.access === 'admin') { <button type="button" class="pvx-btn ghost small" (click)="editFolder(cf)">{{ 'browse.editFolder' | translate }}</button> }
                @if (cf.canDelete) { <button type="button" class="pvx-btn ghost small" (click)="startDelete(cf)">{{ 'browse.deleteFolder' | translate }}</button> }
              }
            </div>
            @if (subfolders().length) {
              <ul class="folders">
                @for (f of subfolders(); track f.id) {
                  <li><button type="button" class="pvx-panel sub" (click)="go(f.id)"><pvx-icon name="folder" [size]="18" />{{ f.name }}</button></li>
                }
              </ul>
            }
          }

          @if (showStarredStrip()) {
            <h2 class="sect"><pvx-icon name="star" [size]="16" />{{ 'browse.starred' | translate }}</h2>
            <ul class="cards">
              @for (d of starred(); track d.id) { <ng-container *ngTemplateOutlet="card; context: { $implicit: d }" /> }
            </ul>
            <h2 class="sect">{{ 'browse.all' | translate }}</h2>
          }

          @if (loaded() && shown().length === 0) {
            <div class="pvx-panel pvx-empty">
              <p>{{ emptyText() | translate }}</p>
              @if (canWrite() && !items().length) {
                <p class="row center">
                  <a class="pvx-btn" routerLink="/templates">{{ 'dashboard.tryTemplate' | translate }}</a>
                  <button type="button" class="pvx-btn primary" (click)="startCreate()">{{ 'dashboard.create' | translate }}</button>
                </p>
              } @else if (query() || tag()) {
                <p><button type="button" class="pvx-btn ghost" (click)="clearFilters()">{{ 'browse.clear' | translate }}</button></p>
              }
            </div>
          } @else {
            <ul class="cards">
              @for (d of shown(); track d.id) { <ng-container *ngTemplateOutlet="card; context: { $implicit: d }" /> }
            </ul>
          }
          <p class="pvx-sr-only" role="status" aria-live="polite">{{ 'browse.count' | translate: { count: shown().length } }}</p>
        </section>
      </div>
    </div>

    <ng-template #card let-d>
      <li class="pvx-panel card">
        <div class="top">
          <a [routerLink]="route(d)" class="title">{{ d.title }}</a>
          <button type="button" class="star" [class.on]="d.starred" (click)="toggleStar(d)" [attr.aria-pressed]="d.starred"
            [attr.aria-label]="'browse.star' | translate: { title: d.title }"><pvx-icon name="star" [size]="18" /></button>
        </div>
        @if (d.description) { <p class="desc">{{ d.description }}</p> }
        @if (d.tags.length) {
          <p class="tags">@for (t of d.tags; track t) { <button type="button" class="pvx-tag" (click)="setTag(t)">{{ t }}</button> }</p>
        }
        <p class="meta">
          @if (d.folderId && place() === 'all' || d.folderId && place() === 'starred') { <span><pvx-icon name="folder" [size]="13" /> {{ pathOf(d.folderId) }}</span> }
          @if (d.template) { <span class="pvx-tag">{{ 'dashboards.template' | translate }}</span> }
          @else { <span class="pvx-num">{{ 'dashboards.panelCount' | translate: { count: d.config?.panels?.length ?? 0 } }}</span> }
          @if (d.roleIds && !d.template) { <span>· {{ viewersLabel(d) }}</span> }
        </p>
        @if (homeName(d)) { <p class="home"><span class="pvx-tag brand">{{ homeName(d) }}</span></p> }
        @if (d.canEdit || (canWrite() && d.template)) {
          @if (organizing() === d.id) {
            <form class="org" (ngSubmit)="saveOrganize(d)">
              <label class="pvx-field"><span>{{ 'browse.folder' | translate }}</span>
                <select class="pvx-select" name="of" [(ngModel)]="orgFolder">
                  @if (canWrite()) { <option value="">{{ 'browse.topLevel' | translate }}</option> }
                  @for (f of editRows(); track f.id) { <option [value]="f.id">{{ f.indent }}{{ f.name }}</option> }
                </select></label>
              <label class="pvx-field"><span>{{ 'browse.tags' | translate }}</span>
                <input class="pvx-input" name="ot" [(ngModel)]="orgTags" maxlength="300" [placeholder]="'browse.tagsPlaceholder' | translate" /></label>
              <div class="row">
                <button class="pvx-btn primary small" type="submit">{{ 'common.save' | translate }}</button>
                <button class="pvx-btn ghost small" type="button" (click)="organizing.set(null)">{{ 'common.cancel' | translate }}</button>
              </div>
            </form>
          } @else {
            <button type="button" class="pvx-btn ghost small org-btn" (click)="startOrganize(d)">{{ 'browse.organize' | translate }}</button>
          }
        }
      </li>
    </ng-template>
  `,
  styles: [`
    .pvx-note { margin-bottom: 16px; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .create { padding: 16px 20px; margin-bottom: 20px; display: flex; flex-direction: column; gap: 16px; }
    .create h2 { font-size: 16px; }
    .create .pvx-field { max-width: 480px; }
    .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; max-width: 760px; }
    fieldset { border: 0; }
    legend { font-size: 13px; font-weight: 700; margin-bottom: 8px; }
    .roles { display: flex; flex-wrap: wrap; gap: 10px 24px; margin-bottom: 6px; }
    small { font-size: 12px; color: var(--pvx-text-muted); }
    .row { display: flex; flex-wrap: wrap; gap: 8px; }
    .row.center { justify-content: center; margin-top: 12px; }
    .layout { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: 20px; align-items: start; }
    .tree { padding: 8px; position: sticky; top: 12px; max-height: calc(100vh - 120px); overflow-y: auto; }
    .tree ul { list-style: none; margin: 0; padding: 0; }
    .tree button { width: 100%; display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 0; background: none; color: var(--pvx-text);
      border-radius: 8px; cursor: pointer; font: inherit; font-size: 14px; text-align: left; min-height: 36px; }
    .tree button span:first-of-type { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tree button:hover { background: var(--pvx-bg-sunken); }
    .tree button.on { background: color-mix(in srgb, var(--pvx-primary) 12%, transparent); color: var(--pvx-link); font-weight: 600; }
    .n { font-size: 12px; color: var(--pvx-text-muted); font-variant-numeric: tabular-nums; }
    .main { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .tools { display: flex; gap: 8px; }
    .search { flex: 1; max-width: 480px; display: flex; align-items: center; gap: 8px; color: var(--pvx-text-muted); }
    .search .pvx-input { flex: 1; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border: 1px solid var(--pvx-border); border-radius: 999px;
      background: var(--pvx-bg-card); color: var(--pvx-text); font: inherit; font-size: 13px; cursor: pointer; min-height: 32px; }
    .chip.on { border-color: var(--pvx-primary); background: color-mix(in srgb, var(--pvx-primary) 12%, transparent); color: var(--pvx-link); }
    .crumbs { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
    .crumbs h2 { font-size: 18px; margin-right: auto; }
    .sect { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 700; color: var(--pvx-text-muted); margin-top: 4px; }
    .folders { list-style: none; display: flex; flex-wrap: wrap; gap: 8px; }
    .sub { display: inline-flex; align-items: center; gap: 8px; padding: 10px 14px; border: 1px solid var(--pvx-border); cursor: pointer; font: inherit; color: var(--pvx-text); }
    .cards { list-style: none; display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; }
    .card { padding: 16px 18px; display: flex; flex-direction: column; gap: 6px; }
    .top { display: flex; align-items: flex-start; gap: 8px; }
    .title { flex: 1; font-size: 16px; font-weight: 700; color: var(--pvx-text); text-decoration: none; }
    .title:hover { color: var(--pvx-link); text-decoration: underline; }
    .star { display: inline-flex; padding: 6px; margin: -6px -6px 0 0; border: 0; background: none; color: var(--pvx-text-muted); cursor: pointer; border-radius: 6px; }
    .star.on { color: #F97316; }
    .star.on ::ng-deep svg { fill: currentColor; }
    .desc { font-size: 14px; color: var(--pvx-text-muted); }
    .tags { display: flex; flex-wrap: wrap; gap: 4px; }
    .tags .pvx-tag { border: 0; cursor: pointer; font-family: inherit; }
    .meta { font-size: 13px; color: var(--pvx-text-muted); display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: auto; }
    .meta span { display: inline-flex; align-items: center; gap: 4px; }
    .org { display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--pvx-border); padding-top: 10px; }
    .org-btn { align-self: flex-start; }
    .grants { list-style: none; margin: 8px 0 12px; padding: 0; display: flex; flex-direction: column; gap: 6px; max-width: 760px; }
    .grants li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 6px 10px; border: 1px solid var(--pvx-border); border-radius: 8px; }
    .grants .who { flex: 1; min-width: 200px; display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .muted { color: var(--pvx-text-muted); font-size: 13px; }
    .add-grant { margin-bottom: 8px; }
    @media (max-width: 760px) {
      .layout { grid-template-columns: 1fr; }
      .tree { position: static; max-height: 220px; }
    }
  `],
})
export class DashboardsComponent implements OnInit {
  private readonly api = inject(DashboardsApiService);
  private readonly admin = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly t = inject(TranslateService);
  private readonly activatedRoute = inject(ActivatedRoute);

  readonly items = signal<DashboardItem[]>([]);
  readonly folders = signal<FolderItem[]>([]);
  readonly roles = signal<Role[]>([]);
  readonly loaded = signal(false);
  readonly error = signal('');
  readonly creating = signal(false);
  readonly canWrite = computed(() => this.auth.can('dashboards:write'));
  /** Folders the caller may add dashboards and sub-folders to: all of them with dashboards:write, else edit or admin grants. */
  readonly editRows = computed<FolderRow[]>(() => this.rows().filter((f) => this.canWrite() || this.editable(f.id)));
  readonly canCreate = computed(() => !this.auth.user()?.locked && (this.canWrite() || this.editRows().length > 0));
  readonly teams = signal<{ id: string; name: string }[]>([]);
  readonly people = signal<PersonRef[]>([]);
  readonly grants = signal<NamedGrant[]>([]);
  readonly levels = FOLDER_LEVELS;
  grantKind: GrantKind = 'team';
  grantId = '';
  grantLevel: FolderLevel = 'view';
  personQuery = '';
  private peopleTimer: ReturnType<typeof setTimeout> | undefined;

  readonly place = signal<Place>('all');
  readonly tag = signal('');
  readonly query = signal('');

  newTitle = '';
  newFolder = '';
  newTags = '';
  newRoles = new Set<string>();

  readonly folderForm = signal<{ id: string | null } | null>(null);
  folderName = '';
  folderParent = '';
  folderRoles = new Set<string>();
  readonly deleting = signal<FolderItem | null>(null);
  moveTo = 'root';
  readonly organizing = signal<string | null>(null);
  orgFolder = '';
  orgTags = '';

  readonly rows = computed<FolderRow[]>(() => folderRows(this.folders()));

  currentAccess(id: string): FolderLevel | null {
    return this.folders().find((f) => f.id === id)?.access ?? null;
  }

  private editable(id: string) {
    const a = this.currentAccess(id);
    return a === 'edit' || a === 'admin';
  }

  /** May choose who has access in this folder ('' for the top level). */
  adminIn(id: string) {
    return this.canWrite() || (!!id && this.currentAccess(id) === 'admin');
  }
  readonly tags = computed(() => tagCounts(this.items()));
  readonly starred = computed(() => this.items().filter((d) => d.starred));
  readonly currentFolder = computed(() => this.folders().find((f) => f.id === this.place()) ?? null);
  readonly subfolders = computed(() => {
    const p = this.place();
    const parent = p === 'root' ? null : p;
    return this.rows().filter((f) => f.parentId === parent);
  });
  readonly heading = computed(() => {
    const p = this.place();
    if (p === 'all') return this.t.instant('browse.all');
    if (p === 'starred') return this.t.instant('browse.starred');
    if (p === 'root') return this.t.instant('browse.topLevel');
    return folderPath(p, this.folders()) || this.t.instant('browse.all');
  });
  readonly shown = computed(() => {
    const p = this.place();
    const tag = this.tag();
    const q = this.query().trim().toLowerCase();
    return this.items().filter((d) =>
      (p === 'all' || (p === 'starred' ? d.starred : p === 'root' ? !d.folderId : d.folderId === p))
      && (!tag || d.tags.includes(tag))
      && (!q || d.title.toLowerCase().includes(q) || (d.description ?? '').toLowerCase().includes(q) || d.tags.some((t) => t.includes(q))));
  });
  readonly showStarredStrip = computed(() => this.place() === 'all' && !this.tag() && !this.query().trim() && this.starred().length > 0);
  readonly emptyText = computed(() => {
    if (!this.items().length) return this.canWrite() ? 'dashboards.emptyWriter' : 'dashboards.emptyViewer';
    if (this.query() || this.tag()) return 'browse.noMatch';
    if (this.place() === 'starred') return 'browse.noStarred';
    return 'browse.emptyFolder';
  });
  /** A folder cannot be moved into itself or one of its own folders. */
  readonly parentChoices = computed(() => {
    const id = this.folderForm()?.id;
    if (!id) return this.rows();
    const banned = new Set([id]);
    for (const f of this.rows()) if (f.parentId && banned.has(f.parentId)) banned.add(f.id);
    return this.editRows().filter((f) => !banned.has(f.id));
  });
  readonly moveChoices = computed(() => {
    const id = this.deleting()?.id;
    const banned = new Set(id ? [id] : []);
    for (const f of this.rows()) if (f.parentId && banned.has(f.parentId)) banned.add(f.id);
    return this.editRows().filter((f) => !banned.has(f.id));
  });

  ngOnInit() {
    this.activatedRoute.queryParamMap.subscribe((q) => {
      // The command palette links here with ?new=1 to start a new dashboard, ?folder=<id> or ?tag=<tag>.
      if (q.get('new') === '1' && this.canWrite()) {
        this.creating.set(true);
        this.router.navigate([], { relativeTo: this.activatedRoute, queryParams: {}, replaceUrl: true });
        return;
      }
      this.place.set(q.get('starred') === '1' ? 'starred' : q.get('folder') || 'all');
      this.tag.set(q.get('tag') ?? '');
      this.query.set(q.get('q') ?? '');
    });
    this.auth.ensureUser().subscribe((u) => {
      // Someone limited to one dashboard never sees this list.
      if (u?.locked && u.homeDashboardId) {
        this.router.navigate(['/d', u.homeDashboardId], { replaceUrl: true });
        return;
      }
      this.api.migrateLocalStars(() => this.load());
      if (this.auth.can('roles:read')) {
        this.admin.roles().subscribe({
          next: (r) => {
            this.roles.set(r);
            const viewer = r.find((x) => x.key === 'viewer');
            if (viewer) this.newRoles.add(viewer.id);
          },
          error: () => undefined,
        });
      }
    });
  }

  private load() {
    this.api.list().subscribe({
      next: (list) => {
        this.items.set(list);
        this.loaded.set(true);
      },
      error: (e) => {
        this.loaded.set(true);
        this.error.set(errorText(e));
      },
    });
    this.api.folders().subscribe({ next: (f) => this.folders.set(f), error: () => undefined });
  }

  /** The open folder, tag and search live in the address, so they can be shared and survive a reload. */
  private sync() {
    const p = this.place();
    this.router.navigate([], {
      relativeTo: this.activatedRoute, replaceUrl: true,
      queryParams: {
        folder: p !== 'all' && p !== 'starred' ? p : null,
        starred: p === 'starred' ? '1' : null,
        tag: this.tag() || null,
        q: this.query().trim() || null,
      },
    });
  }

  go(p: Place) { this.place.set(p); this.sync(); }
  setTag(t: string) { this.tag.set(t); this.sync(); }
  setQuery(q: string) { this.query.set(q); this.sync(); }
  clearFilters() { this.tag.set(''); this.query.set(''); this.sync(); }

  route(d: DashboardItem) { return dashboardRoute(d); }
  pathOf(id: string) { return folderPath(id, this.folders()); }
  isEmpty(f: FolderItem) {
    return !this.folders().some((x) => x.parentId === f.id) && !this.items().some((d) => d.folderId === f.id);
  }

  toggle(set: Set<string>, id: string, on: boolean) {
    if (on) set.add(id);
    else set.delete(id);
  }

  viewersLabel(d: DashboardItem): string {
    const names = this.roles().filter((r) => d.roleIds?.includes(r.id)).map((r) => r.name);
    return names.length ? this.t.instant('dashboards.seenBy', { roles: names.join(', ') }) : this.t.instant('dashboards.editorsOnly');
  }

  /** "Home for Viewer" on cards that some role opens after sign-in. */
  homeName(d: DashboardItem): string {
    const names = this.roles().filter((r) => (r as Role & { homeDashboardId?: string | null }).homeDashboardId === d.id).map((r) => r.name);
    return names.length ? this.t.instant('dashboards.homeFor', { roles: names.join(', ') }) : '';
  }

  readonly exporting = signal(false);

  /** Every dashboard (and the queries they use) as one file. */
  exportAll() {
    this.exporting.set(true);
    this.error.set('');
    this.api.exportFile({ all: true }).subscribe({
      next: (doc) => {
        downloadDashboardFile(doc, `paarvix-dashboards-${new Date().toISOString().slice(0, 10)}`);
        if (doc.warnings.length) this.error.set(doc.warnings.join(' · '));
        this.exporting.set(false);
      },
      error: (e) => {
        this.error.set(errorText(e));
        this.exporting.set(false);
      },
    });
  }

  /** Stars change at once and go back if the server refuses. */
  toggleStar(d: DashboardItem) {
    const on = !d.starred;
    const set = (v: boolean) => this.items.update((list) => list.map((x) => (x.id === d.id ? { ...x, starred: v } : x)));
    set(on);
    this.api.star(d.id, on).subscribe({ error: (e) => { set(!on); this.error.set(errorText(e)); } });
  }

  startCreate() {
    const p = this.place();
    this.newFolder = this.editRows().some((f) => f.id === p) ? p : this.canWrite() ? '' : this.editRows()[0]?.id ?? '';
    this.newTags = this.tag();
    this.creating.set(true);
  }

  create() {
    this.api.create({ title: this.newTitle.trim(), roleIds: this.adminIn(this.newFolder) && this.roles().length ? [...this.newRoles] : [], folderId: this.newFolder || null, tags: parseTags(this.newTags) }).subscribe({
      next: (d) => this.router.navigate(['/d', d.id], { queryParams: { edit: 1 } }),
      error: (e) => this.error.set(errorText(e)),
    });
  }

  startFolder() {
    const p = this.place();
    this.folderName = '';
    this.folderParent = this.editRows().some((f) => f.id === p) ? p : this.canWrite() ? '' : this.editRows()[0]?.id ?? '';
    this.folderRoles = new Set();
    this.grants.set([]);
    this.prepareGrants();
    this.folderForm.set({ id: null });
  }

  editFolder(f: FolderItem) {
    this.folderName = f.name;
    this.folderParent = f.parentId ?? '';
    this.folderRoles = new Set(f.roleIds ?? []);
    this.grants.set([...(f.permissions ?? [])]);
    this.prepareGrants();
    this.folderForm.set({ id: f.id });
  }

  saveFolder() {
    const id = this.folderForm()?.id;
    const admin = id ? this.currentAccess(id) === 'admin' : this.adminIn(this.folderParent);
    const body = {
      name: this.folderName.trim(),
      parentId: this.folderParent || null,
      // The access list is sent only by people who may change it; otherwise a new folder inherits its parent's.
      ...(admin ? { permissions: this.grants().map(({ kind, id: gid, level }) => ({ kind, id: gid, level })) } : {}),
    };
    const req = id ? this.api.updateFolder(id, body) : this.api.createFolder(body);
    req.subscribe({
      next: (f) => {
        this.folderForm.set(null);
        this.error.set('');
        this.load();
        if (!id) this.go(f.id);
      },
      error: (e) => this.error.set(errorText(e)),
    });
  }

  /** Teams for the access list; roles come from roles:read when the person has it. */
  private prepareGrants() {
    this.grantId = '';
    this.grantLevel = 'view';
    this.grantKind = this.roles().length ? 'role' : 'team';
    if (!this.teams().length) this.admin.teams().subscribe({ next: (t) => this.teams.set(t), error: () => undefined });
  }

  findPeople(q: string) {
    clearTimeout(this.peopleTimer);
    this.peopleTimer = setTimeout(() => {
      this.admin.people(q.trim()).subscribe({ next: (p) => this.people.set(p), error: (e) => this.error.set(errorText(e)) });
    }, 250);
  }

  addGrant() {
    const id = this.grantId;
    if (!id || this.grants().some((g) => g.kind === this.grantKind && g.id === id)) return;
    const name = this.grantKind === 'role' ? this.roles().find((r) => r.id === id)?.name
      : this.grantKind === 'team' ? this.teams().find((t) => t.id === id)?.name
      : this.people().find((p) => p.id === id)?.name;
    const detail = this.grantKind === 'user' ? this.people().find((p) => p.id === id)?.email : undefined;
    this.grants.update((list) => [...list, { kind: this.grantKind, id, level: this.grantLevel, name: name ?? id, detail }]);
    this.grantId = '';
  }

  setLevel(i: number, level: FolderLevel) {
    this.grants.update((list) => list.map((g, j) => (j === i ? { ...g, level } : g)));
  }

  removeGrant(i: number) {
    this.grants.update((list) => list.filter((_, j) => j !== i));
  }

  startDelete(f: FolderItem) {
    this.moveTo = f.parentId && this.editable(f.parentId) || f.parentId && this.canWrite() ? f.parentId : this.canWrite() ? 'root' : this.moveChoicesFor(f)[0]?.id ?? 'root';
    this.deleting.set(f);
  }

  private moveChoicesFor(f: FolderItem) {
    const banned = new Set([f.id]);
    for (const r of this.rows()) if (r.parentId && banned.has(r.parentId)) banned.add(r.id);
    return this.editRows().filter((r) => !banned.has(r.id));
  }

  confirmDelete() {
    const f = this.deleting();
    if (!f) return;
    this.api.removeFolder(f.id, this.isEmpty(f) ? undefined : this.moveTo).subscribe({
      next: () => {
        this.deleting.set(null);
        this.go(f.parentId ?? 'all');
        this.load();
      },
      error: (e) => this.error.set(errorText(e)),
    });
  }

  startOrganize(d: DashboardItem) {
    this.orgFolder = d.folderId ?? '';
    this.orgTags = d.tags.join(', ');
    this.organizing.set(d.id);
  }

  saveOrganize(d: DashboardItem) {
    this.api.organize(d.id, { folderId: this.orgFolder || null, tags: parseTags(this.orgTags) }).subscribe({
      next: (saved) => {
        this.items.update((list) => list.map((x) => (x.id === d.id ? { ...x, folderId: saved.folderId, tags: saved.tags } : x)));
        this.organizing.set(null);
        this.error.set('');
        this.api.folders().subscribe({ next: (f) => this.folders.set(f), error: () => undefined });
      },
      error: (e) => this.error.set(errorText(e)),
    });
  }
}
