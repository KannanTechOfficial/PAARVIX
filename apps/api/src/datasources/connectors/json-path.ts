/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { BadRequestException } from '@nestjs/common';

type Step = { key: string } | { index: number } | { all: true };

const MAX_PATH = 200;

/**
 * A small JSONPath subset: `$.data.items`, `results[*].student`, `pages[0].rows`, or plain `data.items`.
 * No filters or scripts, on purpose.
 */
export function parsePath(raw: unknown): Step[] {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text.length > MAX_PATH) throw new BadRequestException('The rows path is too long');
  const body = text.replace(/^\$\.?/, '');
  if (!body) return [];
  const steps: Step[] = [];
  const re = /\.?([^.[\]]+)|\[(\d+|\*)\]/gy;
  let m: RegExpExecArray | null;
  while (re.lastIndex < body.length && (m = re.exec(body))) {
    if (m[1] !== undefined) steps.push(m[1] === '*' ? { all: true } : { key: m[1] });
    else steps.push(m[2] === '*' ? { all: true } : { index: Number(m[2]) });
  }
  if (re.lastIndex !== body.length) throw new BadRequestException('The rows path is not valid. Example: $.data.items');
  return steps;
}

/** Every value the path reaches. Wildcards fan out; missing keys reach nothing. */
export function evaluate(root: unknown, steps: Step[]): unknown[] {
  let current: unknown[] = [root];
  for (const s of steps) {
    const next: unknown[] = [];
    for (const v of current) {
      if (v === null || typeof v !== 'object') continue;
      if ('all' in s) next.push(...(Array.isArray(v) ? v : Object.values(v as object)));
      else if ('index' in s) {
        if (Array.isArray(v) && s.index < v.length) next.push(v[s.index]);
      } else if (Object.prototype.hasOwnProperty.call(v, s.key)) next.push((v as Record<string, unknown>)[s.key]);
    }
    current = next;
  }
  return current;
}

/**
 * The rows of a response. With no path: the response itself when it is a list, else its first list-valued
 * field (as in `{ "data": [...] }`), else the object as one row.
 */
export function selectRows(root: unknown, path: unknown): unknown[] {
  const steps = parsePath(path);
  if (!steps.length) {
    if (Array.isArray(root)) return root;
    if (root && typeof root === 'object') {
      const list = Object.values(root).find(Array.isArray);
      return list ?? [root];
    }
    return [];
  }
  const found = evaluate(root, steps);
  return found.length === 1 && Array.isArray(found[0]) ? found[0] : found;
}

/** One value at a path, for pagination cursors. */
export function valueAt(root: unknown, path: unknown): unknown {
  return evaluate(root, parsePath(path))[0];
}
