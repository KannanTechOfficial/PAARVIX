/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

/**
 * Downloads of what a viewer already sees. Every export is built in the browser from the rows the
 * server returned for this person, so row rules apply exactly as on screen and nothing is fetched again.
 */

type Row = Record<string, unknown>;
export interface ExportData { fields: string[]; rows: Row[] }

/** A safe file name from a panel or dashboard title. */
export function fileName(title: string, ext: string): string {
  const base = (title || 'paarvix').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'paarvix';
  return `${base}.${ext}`;
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadDataUrl(dataUrl: string, name: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * A text cell a spreadsheet would run as a formula (=, +, -, @, tab, return) gets a leading quote,
 * so an exported file can never execute something hidden in the data.
 */
function guard(v: string): string {
  return /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v;
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = guard(typeof v === 'object' ? JSON.stringify(v) : String(v));
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** UTF-8 with a byte-order mark, so Excel shows Tamil and ₹ correctly. */
export function toCsv(d: ExportData): Blob {
  const lines = [d.fields.map(csvCell).join(','), ...d.rows.map((row) => d.fields.map((f) => csvCell(row[f])).join(','))];
  return new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
}

/** Excel workbook. The spreadsheet library is loaded only when someone asks for one. */
export async function toXlsx(d: ExportData, sheet: string): Promise<Blob> {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Paarvix';
  wb.created = new Date();
  const ws = wb.addWorksheet((sheet || 'Data').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Data');
  ws.columns = d.fields.map((f) => ({ header: f, key: f, width: Math.min(40, Math.max(10, f.length + 2)) }));
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  for (const row of d.rows) {
    ws.addRow(d.fields.map((f) => {
      const v = row[f];
      if (v === null || v === undefined) return null;
      if (typeof v === 'number' || typeof v === 'boolean') return v;
      return guard(typeof v === 'object' ? JSON.stringify(v) : String(v));
    }));
  }
  // Whole numbers in Indian grouping (12,34,567); other numbers with two decimals.
  d.fields.forEach((f, i) => {
    const vals = d.rows.map((r) => r[f]).filter((v) => v !== null && v !== undefined);
    if (!vals.length || !vals.every((v) => typeof v === 'number')) return;
    ws.getColumn(i + 1).numFmt = vals.every((v) => Number.isInteger(v))
      ? '[>=10000000]##\\,##\\,##\\,##0;[>=100000]##\\,##\\,##0;##,##0'
      : '#,##0.00';
  });
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** What a panel offers to the whole-dashboard picture. */
export interface PanelSnapshot {
  title: string;
  /** A chart as a PNG data URL. */
  image?: string;
  /** A headline: its value as text. */
  value?: string;
  /** A table: its first rows as text. */
  rows?: ExportData;
}

/**
 * The whole dashboard as one PNG: a title, then the panels two to a row in reading order.
 * Charts are drawn from their own pictures, headlines as large numbers, tables as their first rows.
 */
export async function composeDashboardPng(title: string, panels: PanelSnapshot[], dark: boolean): Promise<string> {
  const W = 1600, pad = 32, gap = 24, cols = 2;
  const cellW = (W - pad * 2 - gap * (cols - 1)) / cols;
  const cellH = 420;
  const head = 96;
  const rowsN = Math.ceil(panels.length / cols);
  const canvas = document.createElement('canvas');
  const scale = 1;
  canvas.width = W * scale;
  canvas.height = (head + rowsN * (cellH + gap) + pad) * scale;
  const ctx = canvas.getContext('2d')!;
  const bg = dark ? '#06080D' : '#F5F6F8', card = dark ? '#0F172A' : '#FFFFFF', ink = dark ? '#F1F5F9' : '#0F172A', muted = dark ? '#94A3B8' : '#475569';
  const font = "'Inter Variable', Inter, system-ui, sans-serif";
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = ink;
  ctx.font = `700 32px ${font}`;
  ctx.fillText(title, pad, 56);
  ctx.fillStyle = muted;
  ctx.font = `400 15px ${font}`;
  ctx.fillText(new Date().toLocaleString('en-IN'), pad, 82);

  const images = await Promise.all(panels.map((p) => (p.image ? loadImage(p.image) : Promise.resolve(null))));
  panels.forEach((p, i) => {
    const x = pad + (i % cols) * (cellW + gap);
    const y = head + Math.floor(i / cols) * (cellH + gap);
    ctx.fillStyle = card;
    roundRect(ctx, x, y, cellW, cellH, 12);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.font = `600 18px ${font}`;
    ctx.fillText(clip(ctx, p.title, cellW - 32), x + 16, y + 32);
    const img = images[i];
    if (img) {
      const boxW = cellW - 32, boxH = cellH - 60;
      const r = Math.min(boxW / img.width, boxH / img.height);
      ctx.drawImage(img, x + 16 + (boxW - img.width * r) / 2, y + 48 + (boxH - img.height * r) / 2, img.width * r, img.height * r);
    } else if (p.value !== undefined) {
      ctx.font = `700 64px ${font}`;
      ctx.fillText(clip(ctx, p.value, cellW - 32), x + 16, y + cellH / 2 + 24);
    } else if (p.rows) {
      ctx.font = `400 14px ${font}`;
      const fields = p.rows.fields.slice(0, 5);
      const colW = (cellW - 32) / Math.max(1, fields.length);
      ctx.fillStyle = muted;
      fields.forEach((f, c) => ctx.fillText(clip(ctx, f, colW - 8), x + 16 + c * colW, y + 64));
      ctx.fillStyle = ink;
      p.rows.rows.slice(0, 12).forEach((row, ri) => {
        fields.forEach((f, c) => ctx.fillText(clip(ctx, row[f] === null || row[f] === undefined ? '—' : String(row[f]), colW - 8), x + 16 + c * colW, y + 92 + ri * 26));
      });
    }
  });
  return canvas.toDataURL('image/png');
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function clip(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '…').width > width) s = s.slice(0, -1);
  return s + '…';
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
