/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import { DashboardFileError, MAX_IMPORT_CHARS, parseDashboardJson } from '@paarvix/shared';
import { parse, stringify } from 'yaml';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Refuses keys that could change object prototypes, at any depth. */
function checkKeys(v: unknown, depth = 0): void {
  if (depth > 64) throw new DashboardFileError('The file is nested too deeply');
  if (Array.isArray(v)) return v.forEach((x) => checkKeys(x, depth + 1));
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) {
      if (FORBIDDEN_KEYS.has(k)) throw new DashboardFileError(`The file contains a key that is not allowed: "${k}"`);
      checkKeys((v as Record<string, unknown>)[k], depth + 1);
    }
  }
}

/**
 * A dashboard file's text as a plain value. JSON when it starts with "{", else YAML.
 * YAML is read with the plain core schema (no custom types), duplicate keys refused, and few aliases,
 * so a small file cannot expand into a huge one.
 */
export function parseDashboardText(text: string): unknown {
  const trimmed = text.trimStart();
  if (!trimmed || trimmed.startsWith('{')) return parseDashboardJson(text);
  if (text.length > MAX_IMPORT_CHARS) throw new DashboardFileError(`The file is too large (limit ${Math.round(MAX_IMPORT_CHARS / 1000)} KB)`);
  let value: unknown;
  try {
    value = parse(text, { schema: 'core', uniqueKeys: true, maxAliasCount: 20, merge: false, strict: true });
  } catch (e) {
    throw new DashboardFileError(`The file is not valid JSON or YAML${e instanceof Error ? `: ${e.message.split('\n')[0]}` : ''}`);
  }
  checkKeys(value);
  return value;
}

/** A dashboard document as YAML text, with a short header so people know what the file is. */
export function toDashboardYaml(doc: unknown): string {
  return `# Paarvix dashboard file. Import it on the Dashboards page.\n${stringify(doc, { lineWidth: 0, aliasDuplicateObjects: false })}`;
}
