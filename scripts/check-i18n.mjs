#!/usr/bin/env node
/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

// CI guard: every text in the English file must also exist in Tamil (and every other language file).
// Fails on a missing key, an empty value, or a {{placeholder}} that the translation dropped.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../apps/web/public/assets/i18n/', import.meta.url).pathname;

/** { "a.b.c": "text" } from nested JSON. */
function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

const placeholders = (s) => new Set(String(s).match(/\{\{\s*\w+\s*\}\}/g)?.map((p) => p.replace(/\s/g, '')) ?? []);

const en = flatten(JSON.parse(readFileSync(join(dir, 'en.json'), 'utf8')));
const others = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'en.json');
let failed = false;

for (const file of others) {
  const lang = flatten(JSON.parse(readFileSync(join(dir, file), 'utf8')));
  const problems = [];
  for (const [key, text] of Object.entries(en)) {
    if (!(key in lang)) problems.push(`missing: ${key}`);
    else if (typeof lang[key] !== 'string' || !lang[key].trim()) problems.push(`empty: ${key}`);
    else {
      const lost = [...placeholders(text)].filter((p) => !placeholders(lang[key]).has(p));
      if (lost.length) problems.push(`placeholder ${lost.join(', ')} dropped: ${key}`);
    }
  }
  const extra = Object.keys(lang).filter((k) => !(k in en));
  if (problems.length) {
    failed = true;
    console.error(`✗ ${file}: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  ${p}`);
  } else {
    console.log(`✓ ${file}: all ${Object.keys(en).length} texts present`);
  }
  if (extra.length) console.warn(`  note: ${extra.length} key(s) in ${file} no longer in en.json: ${extra.join(', ')}`);
}

if (failed) {
  console.error('\nAdd the missing texts in plain, natural wording.');
  process.exit(1);
}
