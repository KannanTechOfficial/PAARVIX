/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { type DashboardLink, MAX_DASHBOARD_LINKS, MAX_PANEL_LINKS, type PanelLink, isSafeLinkUrl } from '@paarvix/shared';
import { IconComponent } from '../../../core/ui/icon.component';

/** Edits the links shown above a dashboard. Saved with the dashboard; the server checks every address. */
@Component({
  selector: 'pvx-dashboard-links-editor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, IconComponent],
  template: `
    <fieldset>
      <legend>{{ 'links.title' | translate }}</legend>
      <p class="hint">{{ 'links.hint' | translate }}</p>
      @for (l of links(); track $index; let i = $index) {
        <div class="link">
          <label class="pvx-field"><span>{{ 'links.kind' | translate }}</span>
            <select class="pvx-select" (change)="patch(i, { kind: $any($event.target).value })">
              <option value="dashboards" [selected]="l.kind === 'dashboards'">{{ 'links.kindTag' | translate }}</option>
              <option value="url" [selected]="l.kind === 'url'">{{ 'links.kindUrl' | translate }}</option>
            </select></label>
          <label class="pvx-field"><span>{{ 'links.linkTitle' | translate }}</span>
            <input class="pvx-input" [value]="l.title" maxlength="60" (change)="patch(i, { title: $any($event.target).value })" /></label>
          @if (l.kind === 'dashboards') {
            <label class="pvx-field"><span>{{ 'links.tag' | translate }}</span>
              <input class="pvx-input" [value]="l.tag ?? ''" maxlength="50" (change)="patch(i, { tag: $any($event.target).value.trim().toLowerCase() })" /></label>
          } @else {
            <label class="pvx-field"><span>{{ 'links.url' | translate }}</span>
              <input class="pvx-input" [value]="l.url ?? ''" maxlength="2000" inputmode="url" placeholder="https://… or /dashboards/…"
                [attr.aria-invalid]="!!l.url && !safe(l.url)" (change)="patch(i, { url: $any($event.target).value.trim() })" />
              @if (l.url && !safe(l.url)) { <small class="warn" role="alert">{{ 'links.badUrl' | translate }}</small> }</label>
          }
          <div class="checks">
            <label class="pvx-check"><input type="checkbox" [checked]="!!l.keepTime" (change)="patch(i, { keepTime: $any($event.target).checked || undefined })" /><span>{{ 'links.keepTime' | translate }}</span></label>
            <label class="pvx-check"><input type="checkbox" [checked]="!!l.keepFilters" (change)="patch(i, { keepFilters: $any($event.target).checked || undefined })" /><span>{{ 'links.keepFilters' | translate }}</span></label>
            <label class="pvx-check"><input type="checkbox" [checked]="!!l.newTab" (change)="patch(i, { newTab: $any($event.target).checked || undefined })" /><span>{{ 'links.newTab' | translate }}</span></label>
          </div>
          <button type="button" class="pvx-btn small ghost" (click)="remove(i)" [attr.aria-label]="'links.remove' | translate"><pvx-icon name="close" [size]="16" /></button>
        </div>
      }
      @if (links().length < max) {
        <button type="button" class="pvx-btn small" (click)="add()"><pvx-icon name="plus" [size]="16" />{{ 'links.add' | translate }}</button>
      }
    </fieldset>
  `,
  styles: [`
    .hint { color: var(--pvx-text-muted); font-size: 13px; }
    .link { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)) auto; gap: 8px; align-items: end; padding: 8px 0; border-bottom: 1px solid var(--pvx-border); }
    .checks { display: flex; flex-direction: column; gap: 2px; }
    .warn { color: var(--pvx-danger); }
  `],
})
export class DashboardLinksEditorComponent {
  readonly links = model.required<DashboardLink[]>();
  readonly max = MAX_DASHBOARD_LINKS;

  safe(url: string) {
    return isSafeLinkUrl(url);
  }

  add() {
    this.links.update((l) => [...l, { kind: 'dashboards', title: 'Related', tag: '' }]);
  }

  patch(i: number, p: Partial<DashboardLink>) {
    this.links.update((l) => l.map((x, n) => (n === i ? { ...x, ...p } : x)));
  }

  remove(i: number) {
    this.links.update((l) => l.filter((_, n) => n !== i));
  }
}

/** A panel's description, background and header links, edited in the panel settings. */
@Component({
  selector: 'pvx-panel-extras-editor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe, IconComponent],
  template: `
    <fieldset class="extras">
      <legend>{{ 'links.panelExtras' | translate }}</legend>
      <label class="pvx-field"><span>{{ 'links.description' | translate }}</span>
        <textarea class="pvx-input" rows="2" maxlength="500" [value]="description() ?? ''" (change)="changed.emit({ description: $any($event.target).value.trim() || undefined })"></textarea>
        <small>{{ 'links.descriptionHint' | translate }}</small></label>
      <label class="pvx-check"><input type="checkbox" [checked]="!!transparent()" (change)="changed.emit({ transparent: $any($event.target).checked || undefined })" />
        <span>{{ 'links.transparent' | translate }}</span></label>
      <div class="pvx-field">
        <span>{{ 'links.panelLinks' | translate }}</span>
        @for (l of panelLinks() ?? []; track $index; let i = $index) {
          <div class="row">
            <input class="pvx-input" [value]="l.title" maxlength="60" [attr.aria-label]="'links.linkTitle' | translate" (change)="setLink(i, { title: $any($event.target).value })" />
            <input class="pvx-input" [value]="l.url" maxlength="2000" inputmode="url" [attr.aria-label]="'links.url' | translate" placeholder="https://"
              [attr.aria-invalid]="!safe(l.url)" (change)="setLink(i, { url: $any($event.target).value.trim() })" />
            <label class="pvx-check"><input type="checkbox" [checked]="!!l.newTab" (change)="setLink(i, { newTab: $any($event.target).checked || undefined })" /><span>{{ 'links.newTab' | translate }}</span></label>
            <button type="button" class="pvx-btn small ghost" (click)="removeLink(i)" [attr.aria-label]="'links.remove' | translate"><pvx-icon name="close" [size]="14" /></button>
          </div>
        }
        @if ((panelLinks()?.length ?? 0) < max) {
          <button type="button" class="pvx-btn small" (click)="addLink()"><pvx-icon name="plus" [size]="14" />{{ 'links.add' | translate }}</button>
        }
      </div>
    </fieldset>
  `,
  styles: [`
    .extras { display: flex; flex-direction: column; gap: 8px; }
    .row { display: grid; grid-template-columns: 1fr 1.5fr auto auto; gap: 6px; align-items: center; margin-bottom: 4px; }
  `],
})
export class PanelExtrasEditorComponent {
  readonly description = input<string | undefined>();
  readonly transparent = input<boolean | undefined>();
  readonly panelLinks = input<PanelLink[] | undefined>();
  readonly changed = output<{ description?: string; transparent?: boolean; links?: PanelLink[] }>();
  readonly max = MAX_PANEL_LINKS;

  safe(url: string) {
    return isSafeLinkUrl(url);
  }

  private emitLinks(list: PanelLink[]) {
    this.changed.emit({ links: list.length ? list : undefined });
  }

  addLink() {
    this.emitLinks([...(this.panelLinks() ?? []), { title: 'More', url: 'https://' }]);
  }

  setLink(i: number, p: Partial<PanelLink>) {
    this.emitLinks((this.panelLinks() ?? []).map((l, n) => (n === i ? { ...l, ...p } : l)));
  }

  removeLink(i: number) {
    this.emitLinks((this.panelLinks() ?? []).filter((_, n) => n !== i));
  }
}
