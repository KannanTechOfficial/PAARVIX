/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import * as ExcelJS from 'exceljs';
import type { DashboardConfig, DashboardFilter, DashboardPanel, QuerySpec } from '@paarvix/shared';

/**
 * The sample College workbook. Every name, number and code is invented: students are "Sample Student 001",
 * register numbers start with DEMO, and values come from a fixed pseudo-random sequence. Nothing is real.
 */

const DEPARTMENTS = ['CSE', 'ECE', 'MECH', 'CIVIL', 'EEE'];
const SUBJECTS: Record<string, string[]> = {
  CSE: ['Data Structures', 'Operating Systems', 'Databases', 'Computer Networks'],
  ECE: ['Signals and Systems', 'Digital Electronics', 'Communication Theory', 'Microprocessors'],
  MECH: ['Thermodynamics', 'Fluid Mechanics', 'Machine Design', 'Manufacturing'],
  CIVIL: ['Structural Analysis', 'Surveying', 'Geotechnics', 'Concrete Technology'],
  EEE: ['Circuit Theory', 'Electrical Machines', 'Power Systems', 'Control Systems'],
};
const STUDENTS_PER_DEPT_YEAR = 12;
const ATTENDANCE_DAYS = 60;

/** A small fixed generator, so the sample is the same on every install. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const grade = (m: number) => (m >= 90 ? 'O' : m >= 80 ? 'A+' : m >= 70 ? 'A' : m >= 60 ? 'B+' : m >= 50 ? 'B' : m >= 40 ? 'C' : 'RA');

/** Writes the workbook to `path`. Attendance ends today, so "last 30 days" always has data. */
export async function writeSampleWorkbook(path: string, today = new Date()): Promise<void> {
  const rnd = random(20261114);
  const wb = new ExcelJS.Workbook();
  const results = wb.addWorksheet('results');
  const attendance = wb.addWorksheet('attendance');
  const fees = wb.addWorksheet('fees');
  results.addRow(['reg_no', 'student', 'department', 'year', 'subject', 'marks', 'grade', 'pass_pct']);
  attendance.addRow(['reg_no', 'department', 'year', 'date', 'present_pct']);
  fees.addRow(['reg_no', 'student', 'department', 'year', 'due_date', 'amount', 'paid', 'balance']);

  const base = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  let n = 0;
  for (const dept of DEPARTMENTS) {
    const deptSkill = 55 + rnd() * 15;
    for (let year = 1; year <= 4; year++) {
      for (let i = 0; i < STUDENTS_PER_DEPT_YEAR; i++) {
        n++;
        const reg = `DEMO${26 - year}${dept}${String(i + 1).padStart(3, '0')}`;
        const name = `Sample Student ${String(n).padStart(3, '0')}`;
        const skill = deptSkill + (rnd() - 0.5) * 30;
        for (const subject of SUBJECTS[dept]) {
          const marks = Math.max(12, Math.min(100, Math.round(skill + (rnd() - 0.5) * 30)));
          results.addRow([reg, name, dept, year, `${dept}: ${subject}`, marks, grade(marks), marks >= 40 ? 100 : 0]);
        }
        const regular = 0.62 + rnd() * 0.36;
        for (let dday = ATTENDANCE_DAYS - 1; dday >= 0; dday--) {
          const date = new Date(base - dday * 86_400_000);
          const weekday = date.getUTCDay();
          if (weekday === 0) continue; // no classes on Sundays
          attendance.addRow([reg, dept, year, date, rnd() < regular ? 100 : 0]);
        }
        const amount = 45000 + year * 5000 + (dept === 'CSE' ? 10000 : 0);
        const paidShare = rnd() < 0.7 ? 1 : Math.round(rnd() * 8) / 10;
        const paid = Math.round(amount * paidShare);
        fees.addRow([reg, name, dept, year, new Date(base + (Math.round(rnd() * 60) - 30) * 86_400_000), amount, paid, amount - paid]);
      }
    }
  }
  attendance.getColumn(4).numFmt = 'yyyy-mm-dd';
  fees.getColumn(5).numFmt = 'yyyy-mm-dd';
  await wb.xlsx.writeFile(path);
}

export interface SampleQuery {
  key: string;
  name: string;
  spec: QuerySpec;
}

/** Builder queries only, so filters and row rules apply to every panel. */
export const SAMPLE_QUERIES: SampleQuery[] = [
  { key: 'students', name: 'Sample · Students', spec: { table: 'fees', aggregates: [{ fn: 'count', as: 'Students' }] } },
  { key: 'pass', name: 'Sample · Pass rate', spec: { table: 'results', aggregates: [{ fn: 'avg', column: 'pass_pct', as: 'Pass %' }] } },
  { key: 'attendance', name: 'Sample · Attendance', spec: { table: 'attendance', aggregates: [{ fn: 'avg', column: 'present_pct', as: 'Attendance %' }] } },
  { key: 'collected', name: 'Sample · Fees collected', spec: { table: 'fees', aggregates: [{ fn: 'sum', column: 'paid', as: 'Collected' }] } },
  {
    key: 'marksByDept', name: 'Sample · Average marks by department',
    spec: { table: 'results', groupBy: ['department'], aggregates: [{ fn: 'avg', column: 'marks', as: 'Average marks' }], orderBy: [{ column: 'department', dir: 'asc' }] },
  },
  {
    key: 'attendanceTrend', name: 'Sample · Attendance by day',
    spec: { table: 'attendance', groupBy: ['date'], aggregates: [{ fn: 'avg', column: 'present_pct', as: 'Attendance %' }], orderBy: [{ column: 'date', dir: 'asc' }] },
  },
  {
    key: 'grades', name: 'Sample · Grade distribution',
    spec: { table: 'results', groupBy: ['grade'], aggregates: [{ fn: 'count', as: 'Papers' }], orderBy: [{ column: 'grade', dir: 'asc' }] },
  },
  {
    key: 'dues', name: 'Sample · Fee dues',
    spec: {
      table: 'fees', columns: ['reg_no', 'student', 'department', 'year', 'due_date', 'balance'],
      filters: [{ column: 'balance', op: 'gt', value: 0 }], orderBy: [{ column: 'balance', dir: 'desc' }], limit: 200,
    },
  },
  { key: 'departments', name: 'Sample · Departments', spec: { table: 'results', groupBy: ['department'], orderBy: [{ column: 'department', dir: 'asc' }] } },
  { key: 'subjects', name: 'Sample · Subjects', spec: { table: 'results', groupBy: ['subject'], orderBy: [{ column: 'subject', dir: 'asc' }] } },
];

/** The ready dashboard. `q` maps a sample query key to its saved id. */
export function sampleDashboardConfig(q: Record<string, string>): DashboardConfig {
  const filters: DashboardFilter[] = [
    { id: 'department', label: 'Department', type: 'select', column: 'department', multiple: true, optionsQueryId: q['departments'] },
    { id: 'year', label: 'Year', type: 'select', column: 'year', options: ['1', '2', '3', '4'] },
    { id: 'subject', label: 'Subject', type: 'select', column: 'subject', multiple: true, optionsQueryId: q['subjects'], dependsOn: ['department'] },
    { id: 'period', label: 'Attendance period', type: 'date', column: 'date', defaultValue: ['last_30_days'] },
  ];
  const p = (id: string, title: string, query: string, viz: DashboardPanel['viz'], role: DashboardPanel['role'], x: number, y: number, w: number, h: number, section = 'overview'): DashboardPanel =>
    ({ id, title, queryId: q[query], viz, role, section, x, y, w, h });
  const panels: DashboardPanel[] = [
    p('students', 'Students', 'students', { type: 'kpi' }, 'headline', 0, 0, 3, 2),
    p('pass', 'Pass rate', 'pass', { type: 'kpi', unit: '%', goodWhen: 'up' }, 'headline', 3, 0, 3, 2),
    p('attendance', 'Attendance', 'attendance', { type: 'kpi', unit: '%', goodWhen: 'up' }, 'headline', 6, 0, 3, 2),
    p('collected', 'Fees collected', 'collected', { type: 'kpi', unit: '₹', goodWhen: 'up' }, 'headline', 9, 0, 3, 2),
    p('trend', 'Attendance by day', 'attendanceTrend', { type: 'line' }, 'story', 0, 2, 12, 4),
    p('marks', 'Average marks by department', 'marksByDept', { type: 'bar' }, 'supporting', 0, 6, 6, 4),
    p('grades', 'Grade distribution', 'grades', { type: 'pie' }, 'supporting', 6, 6, 6, 4),
    p('dues', 'Students with fees due', 'dues', { type: 'table' }, 'detail', 0, 0, 12, 5, 'fees'),
    {
      id: 'about', title: 'About this sample', viz: { type: 'text', text: 'Every name and number here is invented sample data. Upload your own Excel file or connect a database to see your college.' },
      role: 'note', section: 'fees', x: 0, y: 5, w: 12, h: 2,
    },
  ];
  return { schemaVersion: 2, sections: [{ id: 'overview', title: 'Overview' }, { id: 'fees', title: 'Fees' }], panels, filters };
}
