/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { computed, signal } from '@angular/core';

/**
 * Undo and redo by snapshots. The editor calls commit() after each change with the new state;
 * the stack keeps the one before. Changes with the same key in quick succession (typing a title)
 * merge into one step, so one undo removes the whole word, not one letter.
 */
export class History<T> {
  private readonly past = signal<T[]>([]);
  private readonly future = signal<T[]>([]);
  private present: T | null = null;
  private lastKey = '';
  private lastAt = 0;

  readonly canUndo = computed(() => this.past().length > 0);
  readonly canRedo = computed(() => this.future().length > 0);

  constructor(private readonly limit = 100, private readonly mergeMs = 800) {}

  /** Starts a fresh history from this state, for example when editing begins. */
  reset(state: T) {
    this.past.set([]);
    this.future.set([]);
    this.present = state;
    this.lastKey = '';
  }

  commit(state: T, key = '') {
    if (this.present === null) {
      this.present = state;
      return;
    }
    if (JSON.stringify(state) === JSON.stringify(this.present)) return;
    const now = Date.now();
    const merge = key !== '' && key === this.lastKey && now - this.lastAt < this.mergeMs && this.past().length > 0;
    if (!merge) this.past.update((p) => [...p, this.present as T].slice(-this.limit));
    this.present = state;
    this.future.set([]);
    this.lastKey = key;
    this.lastAt = now;
  }

  /** The state to go back to, or null when there is none. */
  undo(): T | null {
    const p = this.past();
    if (!p.length || this.present === null) return null;
    const prev = p[p.length - 1];
    this.past.set(p.slice(0, -1));
    this.future.update((f) => [this.present as T, ...f]);
    this.present = prev;
    this.lastKey = '';
    return prev;
  }

  redo(): T | null {
    const f = this.future();
    if (!f.length || this.present === null) return null;
    const next = f[0];
    this.future.set(f.slice(1));
    this.past.update((p) => [...p, this.present as T]);
    this.present = next;
    this.lastKey = '';
    return next;
  }
}
