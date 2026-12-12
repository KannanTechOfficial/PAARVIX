/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import type { TeamView } from '@paarvix/shared';
import { AuthService } from '../../core/services/auth.service';
import { AdminApiService, type PersonRef, type TeamDetail, errorText } from '../../core/services/admin-api.service';

/** Teams: named groups of people that can be given access like roles. Team admins manage their own team's members. */
@Component({
  selector: 'pvx-admin-teams',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, FormsModule],
  template: `
    <div class="pvx-page">
      <header class="pvx-page-head">
        <div>
          <h1>{{ 'teams.title' | translate }}</h1>
          <p>{{ 'teams.subtitle' | translate }}</p>
        </div>
      </header>

      @if (error()) { <p class="pvx-note error" role="alert">{{ error() }}</p> }
      @if (notice()) { <p class="pvx-note ok" role="status">{{ notice() }}</p> }

      @if (canCreate()) {
        <form class="pvx-panel add" (ngSubmit)="create()">
          <h2>{{ 'teams.new' | translate }}</h2>
          <div class="grid">
            <label class="pvx-field"><span>{{ 'teams.name' | translate }}</span>
              <input class="pvx-input" name="tname" [(ngModel)]="newName" maxlength="60" required /></label>
            <label class="pvx-field"><span>{{ 'teams.email' | translate }}</span>
              <input class="pvx-input" type="email" name="temail" [(ngModel)]="newEmail" maxlength="200" />
              <small>{{ 'teams.emailHint' | translate }}</small></label>
          </div>
          <button class="pvx-btn primary" type="submit" [disabled]="busy() || newName.trim().length < 2">{{ 'teams.create' | translate }}</button>
        </form>
      }

      <div class="pvx-table-wrap">
        <table class="pvx-table">
          <caption class="pvx-sr-only">{{ 'teams.title' | translate }}</caption>
          <thead><tr>
            <th scope="col">{{ 'teams.name' | translate }}</th>
            <th scope="col">{{ 'teams.email' | translate }}</th>
            <th scope="col" class="num">{{ 'teams.members' | translate }}</th>
            <th scope="col">{{ 'teams.you' | translate }}</th>
            <th scope="col"><span class="pvx-sr-only">{{ 'admin.actions' | translate }}</span></th>
          </tr></thead>
          <tbody>
            @for (t of visible(); track t.id) {
              <tr [class.on]="open()?.id === t.id">
                <th scope="row"><strong>{{ t.name }}</strong></th>
                <td>{{ t.email || '—' }}</td>
                <td class="num pvx-num">{{ t.memberCount }}</td>
                <td>@if (t.membership) { <span class="pvx-tag" [class.ok]="t.membership === 'admin'">{{ 'teams.role.' + t.membership | translate }}</span> }</td>
                <td class="end">
                  <button type="button" class="pvx-btn small" (click)="show(t)" [attr.aria-expanded]="open()?.id === t.id">
                    {{ (t.canManage ? 'teams.manage' : 'teams.view') | translate }}</button>
                  @if (t.canDelete) {
                    <button type="button" class="pvx-btn small danger" (click)="remove(t)">{{ 'teams.delete' | translate }}</button>
                  }
                </td>
              </tr>
            } @empty {
              <tr><td colspan="5" class="pvx-empty">{{ 'teams.none' | translate }}</td></tr>
            }
          </tbody>
        </table>
      </div>

      @if (open(); as t) {
        <section class="pvx-panel detail" [attr.aria-label]="t.name">
          <h2>{{ t.name }}</h2>
          @if (t.canManage) {
            <form class="grid" (ngSubmit)="saveTeam(t)">
              <label class="pvx-field"><span>{{ 'teams.name' | translate }}</span>
                <input class="pvx-input" name="ename" [(ngModel)]="editName" maxlength="60" required /></label>
              <label class="pvx-field"><span>{{ 'teams.email' | translate }}</span>
                <input class="pvx-input" type="email" name="eemail" [(ngModel)]="editEmail" maxlength="200" /></label>
              <div><button class="pvx-btn" type="submit" [disabled]="busy() || editName.trim().length < 2">{{ 'common.save' | translate }}</button></div>
            </form>
          }

          <h3>{{ 'teams.members' | translate }}</h3>
          <div class="pvx-table-wrap">
            <table class="pvx-table">
              <caption class="pvx-sr-only">{{ 'teams.membersOf' | translate: { team: t.name } }}</caption>
              <thead><tr>
                <th scope="col">{{ 'teams.person' | translate }}</th>
                <th scope="col">{{ 'teams.teamAdmin' | translate }}</th>
                <th scope="col">{{ 'teams.added' | translate }}</th>
                <th scope="col"><span class="pvx-sr-only">{{ 'admin.actions' | translate }}</span></th>
              </tr></thead>
              <tbody>
                @for (m of t.members; track m.userId) {
                  <tr>
                    <th scope="row"><strong>{{ m.name }}</strong><span class="sub">{{ m.email }}</span>
                      @if (!m.isActive) { <span class="pvx-tag">{{ 'teams.inactive' | translate }}</span> }</th>
                    <td>
                      @if (t.canManage) {
                        <label class="pvx-check"><input type="checkbox" [checked]="m.isAdmin" [disabled]="busy()" (change)="setAdmin(t, m.userId, $any($event.target).checked)" />
                          <span class="pvx-sr-only">{{ 'teams.makeAdmin' | translate: { name: m.name } }}</span></label>
                      } @else if (m.isAdmin) { <span class="pvx-tag ok">{{ 'teams.role.admin' | translate }}</span> }
                    </td>
                    <td class="pvx-num">{{ date(m.addedAt) }}</td>
                    <td class="end">
                      @if (t.canManage) {
                        <button type="button" class="pvx-btn small danger" (click)="removeMember(t, m.userId, m.name)">{{ 'teams.removeMember' | translate }}</button>
                      }
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="4" class="pvx-empty">{{ 'teams.noMembers' | translate }}</td></tr>
                }
              </tbody>
            </table>
          </div>

          @if (t.canManage) {
            <form class="grid add-member" (ngSubmit)="search()">
              <label class="pvx-field"><span>{{ 'teams.findPerson' | translate }}</span>
                <input class="pvx-input" type="search" name="q" [(ngModel)]="query" maxlength="100" [placeholder]="'teams.findHint' | translate" /></label>
              <div><button class="pvx-btn" type="submit" [disabled]="busy()">{{ 'teams.search' | translate }}</button></div>
            </form>
            @if (people().length) {
              <ul class="people" [attr.aria-label]="'teams.results' | translate">
                @for (p of people(); track p.id) {
                  <li><span><strong>{{ p.name }}</strong> <span class="sub">{{ p.email }}</span></span>
                    @if (isMember(t, p.id)) { <span class="pvx-tag">{{ 'teams.already' | translate }}</span> }
                    @else { <button type="button" class="pvx-btn small primary" [disabled]="busy()" (click)="addMember(t, p)">{{ 'teams.add' | translate }}</button> }
                  </li>
                }
              </ul>
            } @else if (searched()) { <p class="hint">{{ 'teams.noPeople' | translate }}</p> }
          }
        </section>
      }
    </div>
  `,
  styles: [`
    .pvx-note { margin-bottom: 16px; }
    .add, .detail { padding: 16px 20px; margin-bottom: 20px; display: flex; flex-direction: column; gap: 14px; align-items: flex-start; }
    .detail { margin-top: 20px; }
    .add h2, .detail h2 { font-size: 16px; font-weight: 700; }
    .detail h3 { font-size: 14px; font-weight: 700; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px 16px; width: 100%; align-items: end; }
    small, .hint { font-size: 12px; color: var(--pvx-text-muted); }
    .num { text-align: right; }
    td.end { text-align: right; white-space: nowrap; }
    td.end .pvx-btn + .pvx-btn { margin-left: 6px; }
    .sub { display: block; font-size: 12px; font-weight: 400; color: var(--pvx-text-muted); }
    .pvx-table-wrap { width: 100%; }
    .people { list-style: none; margin: 0; padding: 0; width: 100%; display: flex; flex-direction: column; gap: 6px; }
    .people li { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 8px 10px; border: 1px solid var(--pvx-border); border-radius: 8px; }
    .people .sub { display: inline; }
  `],
})
export class TeamsComponent implements OnInit {
  private readonly api = inject(AdminApiService);
  private readonly auth = inject(AuthService);
  private readonly t = inject(TranslateService);

  readonly teams = signal<TeamView[]>([]);
  readonly open = signal<TeamDetail | null>(null);
  readonly people = signal<PersonRef[]>([]);
  readonly searched = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly canCreate = computed(() => this.auth.can('teams:write'));
  /** People who cannot see every team see the ones they are in. */
  readonly visible = computed(() => (this.auth.can('teams:read') || this.auth.can('teams:write') ? this.teams() : this.teams().filter((x) => x.membership)));

  newName = '';
  newEmail = '';
  editName = '';
  editEmail = '';
  query = '';

  ngOnInit() { this.load(); }

  private load() {
    this.api.teams().subscribe({ next: (list) => this.teams.set(list), error: (e) => this.error.set(errorText(e)) });
  }

  private fail = (e: unknown) => {
    this.busy.set(false);
    this.notice.set('');
    this.error.set(errorText(e));
  };

  private done(message: string) {
    this.busy.set(false);
    this.error.set('');
    this.notice.set(message);
  }

  /** DD-MM-YYYY, as everywhere in Paarvix. */
  date(iso: string) {
    const d = new Date(iso);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`;
  }

  isMember(t: TeamDetail, userId: string) { return t.members.some((m) => m.userId === userId); }

  private setOpen(d: TeamDetail) {
    this.open.set(d);
    this.editName = d.name;
    this.editEmail = d.email ?? '';
    this.teams.update((list) => list.map((x) => (x.id === d.id ? { ...x, name: d.name, email: d.email, memberCount: d.members.length } : x)));
  }

  show(t: TeamView) {
    if (this.open()?.id === t.id) { this.open.set(null); return; }
    this.people.set([]);
    this.searched.set(false);
    this.query = '';
    this.api.team(t.id).subscribe({ next: (d) => this.setOpen(d), error: this.fail });
  }

  create() {
    this.busy.set(true);
    this.api.createTeam({ name: this.newName.trim(), email: this.newEmail.trim() || null }).subscribe({
      next: (team) => {
        this.done(this.t.instant('teams.created', { name: team.name }));
        this.newName = '';
        this.newEmail = '';
        this.load();
      },
      error: this.fail,
    });
  }

  saveTeam(t: TeamDetail) {
    this.busy.set(true);
    this.api.updateTeam(t.id, { name: this.editName.trim(), email: this.editEmail.trim() || null }).subscribe({
      next: (v) => {
        this.done(this.t.instant('teams.saved', { name: v.name }));
        this.open.set({ ...t, name: v.name, email: v.email });
        this.load();
      },
      error: this.fail,
    });
  }

  remove(t: TeamView) {
    if (!confirm(this.t.instant('teams.confirmDelete', { name: t.name }))) return;
    this.busy.set(true);
    this.api.deleteTeam(t.id).subscribe({
      next: () => {
        this.done(this.t.instant('teams.deleted', { name: t.name }));
        if (this.open()?.id === t.id) this.open.set(null);
        this.load();
      },
      error: this.fail,
    });
  }

  search() {
    this.busy.set(true);
    this.api.people(this.query.trim()).subscribe({
      next: (list) => {
        this.busy.set(false);
        this.people.set(list);
        this.searched.set(true);
      },
      error: this.fail,
    });
  }

  addMember(t: TeamDetail, p: PersonRef) {
    this.busy.set(true);
    this.api.addMember(t.id, p.id).subscribe({
      next: (d) => { this.setOpen(d); this.done(this.t.instant('teams.memberAdded', { name: p.name, team: t.name })); },
      error: this.fail,
    });
  }

  setAdmin(t: TeamDetail, userId: string, on: boolean) {
    this.busy.set(true);
    this.api.setMemberAdmin(t.id, userId, on).subscribe({
      next: (d) => { this.setOpen(d); this.done(this.t.instant('teams.saved', { name: t.name })); },
      error: (e) => { this.fail(e); this.open.set({ ...t }); },
    });
  }

  removeMember(t: TeamDetail, userId: string, name: string) {
    if (!confirm(this.t.instant('teams.confirmRemoveMember', { name, team: t.name }))) return;
    this.busy.set(true);
    this.api.removeMember(t.id, userId).subscribe({
      next: (d) => { this.setOpen(d); this.done(this.t.instant('teams.memberRemoved', { name, team: t.name })); },
      error: this.fail,
    });
  }
}
