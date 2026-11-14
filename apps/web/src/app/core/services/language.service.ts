/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { Injectable, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

export type Language = 'en' | 'ta';
export const LANGUAGES: Language[] = ['en', 'ta'];

/** The interface language. A choice made here is remembered on this device. */
@Injectable({ providedIn: 'root' })
export class LanguageService {
  private readonly t = inject(TranslateService);
  private readonly storageKey = 'pvx_lang';
  readonly lang = signal<Language>('en');

  /** On start: this device's choice, else the person's language, else English. */
  init(userLanguage?: string) {
    const saved = this.saved();
    const lang = saved ?? (userLanguage === 'ta' ? 'ta' : 'en');
    this.apply(lang);
  }

  use(lang: Language) {
    this.apply(lang);
    try {
      localStorage.setItem(this.storageKey, lang);
    } catch {
      /* storage blocked: the choice lasts for this visit */
    }
  }

  private apply(lang: Language) {
    this.lang.set(lang);
    this.t.use(lang);
    document.documentElement.lang = lang;
  }

  private saved(): Language | null {
    try {
      const v = localStorage.getItem(this.storageKey);
      return v === 'en' || v === 'ta' ? v : null;
    } catch {
      return null;
    }
  }
}
