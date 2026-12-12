/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import {
  ExpressionError, evaluateScalar, expressionRefs, mathFrame, parseExpression, reduceFrame, resampleFrame, thresholdFrame,
} from '../src/expressions';
import { mergePanelFrames, panelQueriesBlockSchema, panelQueriesOf, panelTimeRange, runPanelExpressions, thinRows } from '../src/panel-queries';

const calc = (src: string, vars: Record<string, number> = {}) => evaluateScalar(src, vars);

describe('expression parser', () => {
  it('follows the usual order of operations', () => {
    expect(calc('1 + 2 * 3')).toBe(7);
    expect(calc('(1 + 2) * 3')).toBe(9);
    expect(calc('10 - 4 - 3')).toBe(3);
    expect(calc('2 ^ 3 ^ 2')).toBe(512);
    expect(calc('-2 ^ 2')).toBe(-4);
    expect(calc('7 % 4')).toBe(3);
    expect(calc('.5 + 1e2')).toBe(100.5);
  });

  it('compares and combines as 1 and 0', () => {
    expect(calc('3 > 2')).toBe(1);
    expect(calc('3 <= 2')).toBe(0);
    expect(calc('1 == 1 && 2 != 3')).toBe(1);
    expect(calc('0 || !0')).toBe(1);
  });

  it('reads references and calls only listed functions', () => {
    expect(calc('$A / $B * 100', { A: 3, B: 4 })).toBe(75);
    expect(calc('${A} + 1', { A: 1 })).toBe(2);
    expect(calc('round(2.345, 2) + abs(-1) + max(1, 5, 3)')).toBeCloseTo(8.35);
    expect(calc('fill($A / 0, 7)', { A: 1 })).toBe(7);
    expect(expressionRefs(parseExpression('$A + ${B.total fees} + $A'))).toEqual([{ refId: 'A' }, { refId: 'B', column: 'total fees' }]);
  });

  it('gives null for division by zero', () => {
    expect(calc('1 / 0')).toBeNull();
    expect(calc('sqrt(-1)')).toBeNull();
  });

  it('refuses anything that is not part of the language', () => {
    for (const bad of [
      '', 'constructor', 'process.exit()', '$A.__proto__.x', 'alert(1)', '1 +', '(1', '1 2', '$a', '"text"', 'a = 1', '[1]', '`x`',
      'toString(1)', '__proto__(1)', 'round()', 'x => 1', '1;2',
    ]) {
      expect(() => parseExpression(bad)).toThrow(ExpressionError);
    }
    expect(() => parseExpression('1+'.repeat(300) + '1')).toThrow(ExpressionError);
    expect(() => parseExpression('('.repeat(60) + '1' + ')'.repeat(60))).toThrow(ExpressionError);
    expect(() => calc('$Z', { A: 1 })).toThrow('not known');
  });
});

describe('expressions over results', () => {
  const A = { fields: ['time', 'pass'], rows: [{ time: '2026-01-01T00:00:00Z', pass: 30 }, { time: '2026-01-02T00:00:00Z', pass: '45' }, { time: '2026-01-03T00:00:00Z', pass: 50 }] };
  const B = { fields: ['time', 'total'], rows: [{ time: '2026-01-01T00:00:00Z', total: 60 }, { time: '2026-01-02T00:00:00Z', total: 90 }] };

  it('math matches rows by their first column', () => {
    const r = mathFrame('$A / $B * 100', { A, B }, 'C');
    expect(r.fields).toEqual(['time', 'C']);
    expect(r.rows).toEqual([{ time: '2026-01-01T00:00:00Z', C: 50 }, { time: '2026-01-02T00:00:00Z', C: 50 }]);
  });

  it('a one-row result is used on every row', () => {
    const total = { fields: ['n'], rows: [{ n: 10 }] };
    expect(mathFrame('$A - $T', { A, T: total }, 'D').rows.map((r) => r['D'])).toEqual([20, 35, 40]);
  });

  it('reduce, threshold and resample', () => {
    expect(reduceFrame(A, 'mean', 'R').rows).toEqual([{ series: 'pass', R: (30 + 45 + 50) / 3 }]);
    expect(reduceFrame(A, 'count', 'R').rows[0]['R']).toBe(3);
    expect(thresholdFrame(A, 'gt', 40, undefined, 'T').rows.map((r) => r['T'])).toEqual([0, 1, 1]);
    expect(thresholdFrame(A, 'between', 40, 46, 'T').rows.map((r) => r['T'])).toEqual([0, 1, 0]);
    const day = 86_400_000;
    const from = Date.parse('2026-01-01T00:00:00Z');
    const gappy = { fields: ['time', 'v'], rows: [{ time: '2026-01-01T00:00:00Z', v: 1 }, { time: '2026-01-03T00:00:00Z', v: 3 }] };
    expect(resampleFrame(gappy, day, 'previous', { from, to: from + 2 * day }).rows.map((r) => r['v'])).toEqual([1, 1, 3]);
    expect(resampleFrame(gappy, day, 'zero', { from, to: from + 2 * day }).rows.map((r) => r['v'])).toEqual([1, 0, 3]);
    expect(resampleFrame(gappy, day, 'none', { from, to: from + 2 * day }).rows).toHaveLength(2);
    expect(() => resampleFrame(gappy, 1000, 'null', { from, to: from + 30 * day })).toThrow('points');
  });

  it('runs expressions in order and names the one that fails', () => {
    const all = runPanelExpressions([
      { refId: 'C', type: 'math', expression: '$A / $B' },
      { refId: 'D', type: 'reduce', input: 'C', reducer: 'max' },
    ], { A, B });
    expect(all['D'].rows[0]['D']).toBe(0.5);
    expect(() => runPanelExpressions([{ refId: 'C', type: 'math', expression: '$X' }], { A })).toThrow('Expression C');
  });
});

describe('panel queries', () => {
  it('reads an older single query as query A', () => {
    expect(panelQueriesOf({ queryId: 'q1' })).toEqual([{ refId: 'A', queryId: 'q1' }]);
    expect(panelQueriesOf({})).toEqual([]);
  });

  it('checks names, inputs and formulas', () => {
    const ok = panelQueriesBlockSchema.safeParse({
      queries: [{ refId: 'A', queryId: 'q1' }, { refId: 'B', inline: { datasourceId: 'd', kind: 'sql', sql: 'select 1' } }],
      expressions: [{ refId: 'C', type: 'math', expression: '$A + $B' }],
    });
    expect(ok.success).toBe(true);
    const bad = panelQueriesBlockSchema.safeParse({
      queries: [{ refId: 'A', queryId: 'q1' }, { refId: 'A', queryId: 'q2' }],
      expressions: [{ refId: 'C', type: 'math', expression: '$D' }, { refId: 'E', type: 'reduce', input: 'A' }],
    });
    expect(bad.success).toBe(false);
    expect(bad.error!.issues.map((i) => i.message).join(' ')).toMatch(/twice.*\$D.*reduce/);
  });

  it('merges series by name, tables by concatenation or join', () => {
    const a = { fields: ['month', 'count'], rows: [{ month: 'Jan', count: 1 }, { month: 'Feb', count: 2 }] };
    const b = { fields: ['month', 'count'], rows: [{ month: 'Feb', count: 5 }, { month: 'Mar', count: 6 }] };
    const s = mergePanelFrames([{ refId: 'A', frame: a }, { refId: 'B', frame: b }], undefined, 'bar');
    expect(s.fields).toEqual(['month', 'count', 'count (B)']);
    expect(s.rows).toEqual([{ month: 'Jan', count: 1, 'count (B)': null }, { month: 'Feb', count: 2, 'count (B)': 5 }, { month: 'Mar', count: null, 'count (B)': 6 }]);
    expect(mergePanelFrames([{ refId: 'A', frame: a }, { refId: 'B', frame: b }], undefined, 'table').rows).toHaveLength(4);
    expect(mergePanelFrames([{ refId: 'A', frame: a }, { refId: 'B', frame: b }], { mode: 'join', on: 'month' }, 'table').rows).toHaveLength(3);
  });

  it('shifts and narrows the panel time, and thins rows', () => {
    const r = { from: 0, to: 10 * 86_400_000 };
    expect(panelTimeRange(r, { timeFrom: '1d', timeShift: '1d' })).toEqual({ from: 8 * 86_400_000, to: 9 * 86_400_000 });
    const rows = Array.from({ length: 101 }, (_, i) => i);
    const thin = thinRows(rows, 11);
    expect(thin).toHaveLength(11);
    expect(thin[0]).toBe(0);
    expect(thin[10]).toBe(100);
  });
});

describe('dashboard file version 2', () => {
  it('upgrades a version 1 panel query into query A', () => {
    const { readDashboardDocument } = require('../src/dashboard-io');
    const doc = readDashboardDocument({
      format: 'paarvix-dashboards', schemaVersion: 1, paarvixVersion: 'x',
      datasources: [{ ref: 'ds-1', name: 'DB', type: 'postgres' }],
      queries: [{ ref: 'q-1', name: 'Q', kind: 'sql', datasource: 'ds-1', sql: 'select 1' }],
      dashboards: [{ uid: 'd1', title: 'Dash', config: { schemaVersion: 2, panels: [{ id: 'p', title: 'T', queryId: 'q-1', viz: { type: 'bar' }, x: 0, y: 0, w: 6, h: 4 }] } }],
    });
    expect(doc.schemaVersion).toBe(2);
    expect(doc.dashboards[0].config.panels[0].queries).toEqual([{ refId: 'A', queryId: 'q-1' }]);
    expect(doc.dashboards[0].config.panels[0].queryId).toBeUndefined();
  });
});
