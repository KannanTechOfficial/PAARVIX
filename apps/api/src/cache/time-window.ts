/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * A relative range such as "last hour" ends at "now", which is different on every request, so its
 * results could never be shared. When a source keeps results, a range that ends within one keep time
 * of now is moved back to the last whole keep-time step: everyone opening the dashboard in that step
 * asks the same question. The width stays the same, and the newest data is at most one keep time old,
 * which is what the keep time promises anyway. Ranges that ended earlier are left as they are.
 */
export function snapLiveRange<T extends { from: number; to: number }>(time: T, ttlSeconds: number, now = Date.now()): T {
  const step = Math.floor(ttlSeconds) * 1000;
  if (step <= 0 || now - time.to > step) return time;
  const shift = time.to - Math.floor(time.to / step) * step;
  return { ...time, from: time.from - shift, to: time.to - shift };
}
