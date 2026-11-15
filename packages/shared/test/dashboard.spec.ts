/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import {
  byReadingOrder, DashboardConfig, DashboardPanel, defaultRole, EMBED_DOMAIN, emptyDashboardConfig,
  isEmbedAllowed, isSafeImageSrc, MAX_IMAGE_DATA_URL, needsQuery, toneFor, upgradeDashboardConfig,
} from '../src/dashboard';

const panel = (id: string, type: DashboardPanel['viz']['type'], x: number, y: number, extra: Partial<DashboardPanel> = {}): DashboardPanel => ({
  id, title: id, viz: { type }, x, y, w: 4, h: 3, ...extra,
});

describe('toneFor', () => {
  const t = [{ value: 75, tone: 'good' as const }, { value: 0, tone: 'bad' as const }, { value: 50, tone: 'warn' as const }];
  it('takes the highest threshold reached, whatever the order', () => {
    expect(toneFor(-1, t)).toBeNull();
    expect(toneFor(0, t)).toBe('bad');
    expect(toneFor(60, t)).toBe('warn');
    expect(toneFor(75, t)).toBe('good');
  });
  it('none without thresholds or with a non-finite value', () => {
    expect(toneFor(10, undefined)).toBeNull();
    expect(toneFor(10, [])).toBeNull();
    expect(toneFor(NaN, t)).toBeNull();
    expect(toneFor(Infinity, t)).toBeNull();
  });
  it('does not reorder the caller array', () => {
    const copy = [...t];
    toneFor(60, t);
    expect(t).toEqual(copy);
  });
});

describe('isSafeImageSrc', () => {
  it('accepts https and small raster data URLs', () => {
    expect(isSafeImageSrc('https://example.com/a.png')).toBe(true);
    expect(isSafeImageSrc('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
  });
  it.each([
    'http://example.com/a.png', 'javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+',
    'data:image/png;base64,<script>', 'not a url', '', 'https://e.com/' + 'a'.repeat(2000),
  ])('refuses %p', (s) => expect(isSafeImageSrc(s)).toBe(false));
  it('refuses non-strings and oversized data URLs', () => {
    expect(isSafeImageSrc(42)).toBe(false);
    expect(isSafeImageSrc('data:image/png;base64,' + 'A'.repeat(MAX_IMAGE_DATA_URL))).toBe(false);
  });
});

describe('isEmbedAllowed', () => {
  const domains = ['example.com', '*.college.edu'];
  it.each([
    ['https://example.com/x', true],
    ['https://EXAMPLE.com/x', true],
    ['https://a.college.edu/', true],
    ['https://a.b.college.edu/', true],
    ['https://college.edu/', false],
    ['https://evilcollege.edu/', false],
    ['https://sub.example.com/', false],
    ['https://example.com.evil.io/', false],
    ['http://example.com/', false],
    ['https://user:pw@example.com/', false],
    ['javascript:alert(1)', false],
    ['garbage', false],
  ])('%s -> %s', (url, ok) => expect(isEmbedAllowed(url, domains)).toBe(ok));
  it('nothing is allowed with an empty list or a non-string', () => {
    expect(isEmbedAllowed('https://example.com', [])).toBe(false);
    expect(isEmbedAllowed(null, domains)).toBe(false);
    expect(isEmbedAllowed('https://example.com/' + 'a'.repeat(2000), domains)).toBe(false);
  });
  it('EMBED_DOMAIN accepts plain and wildcard domains only', () => {
    expect(EMBED_DOMAIN.test('example.com')).toBe(true);
    expect(EMBED_DOMAIN.test('*.example.com')).toBe(true);
    expect(EMBED_DOMAIN.test('*')).toBe(false);
    expect(EMBED_DOMAIN.test('https://example.com')).toBe(false);
    expect(EMBED_DOMAIN.test('a.*.com')).toBe(false);
  });
});

describe('roles and order', () => {
  it('defaultRole', () => {
    expect(defaultRole('kpi')).toBe('headline');
    expect(defaultRole('text')).toBe('note');
    expect(defaultRole('table')).toBe('detail');
    expect(defaultRole('gauge')).toBe('supporting');
    expect(defaultRole('bar', true)).toBe('story');
    expect(defaultRole('bar')).toBe('supporting');
  });
  it('needsQuery', () => {
    expect(needsQuery('text')).toBe(false);
    expect(needsQuery('iframe')).toBe(false);
    expect(needsQuery('bar')).toBe(true);
  });
  it('byReadingOrder sorts by row then column', () => {
    const ps = [panel('c', 'bar', 4, 3), panel('b', 'bar', 6, 0), panel('a', 'bar', 0, 0)];
    expect(ps.sort(byReadingOrder).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });
  it('emptyDashboardConfig is version 2 with one section', () => {
    expect(emptyDashboardConfig()).toEqual({ schemaVersion: 2, sections: [{ id: 'main', title: '' }], panels: [] });
  });
});

describe('upgradeDashboardConfig', () => {
  it('handles null', () => {
    expect(upgradeDashboardConfig(null)).toEqual({ schemaVersion: 2, sections: [{ id: 'main', title: '' }], panels: [], filters: [] });
  });

  it('upgrades v1: one section, roles by type, first line/bar chart is the story', () => {
    const v1: DashboardConfig = {
      schemaVersion: 1,
      panels: [panel('line2', 'line', 0, 6), panel('kpi', 'kpi', 0, 0), panel('gauge', 'gauge', 4, 0), panel('bar1', 'bar', 0, 3), panel('t', 'table', 0, 9)],
    };
    const out = upgradeDashboardConfig(v1);
    const roles = Object.fromEntries(out.panels.map((p) => [p.id, p.role]));
    expect(roles).toEqual({ kpi: 'headline', gauge: 'supporting', bar1: 'story', line2: 'supporting', t: 'detail' });
    expect(out.panels.every((p) => p.section === 'main')).toBe(true);
    expect(out.schemaVersion).toBe(2);
  });

  it('keeps chosen roles, moves panels with unknown sections to the first, keeps filters', () => {
    const cfg: DashboardConfig = {
      schemaVersion: 2,
      sections: [{ id: 's1', title: 'One' }, { id: 's2', title: 'Two' }],
      panels: [panel('a', 'bar', 0, 0, { role: 'detail', section: 's2' }), panel('b', 'line', 0, 1, { section: 'gone' })],
      filters: [{ id: 'f', label: 'F', type: 'select' }],
    };
    const out = upgradeDashboardConfig(cfg);
    expect(out.panels.find((p) => p.id === 'a')).toMatchObject({ role: 'detail', section: 's2' });
    expect(out.panels.find((p) => p.id === 'b')).toMatchObject({ role: 'story', section: 's1' });
    expect(out.filters).toHaveLength(1);
  });

  it('is idempotent and does not mutate the input', () => {
    const v1: DashboardConfig = { schemaVersion: 1, panels: [panel('a', 'bar', 0, 0)] };
    const snapshot = JSON.stringify(v1);
    const once = upgradeDashboardConfig(v1);
    expect(upgradeDashboardConfig(once)).toEqual(once);
    expect(JSON.stringify(v1)).toBe(snapshot);
  });
});
