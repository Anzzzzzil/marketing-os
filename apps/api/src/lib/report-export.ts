/**
 * Report exports: CSV (opens in Excel / Google Sheets) and PDF. Both include
 * the metric definitions and the missing-data notes, as the blueprint asks.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import {
  METRIC_ORIGIN_LABELS,
  TARGET_STATUS_LABELS,
  formatMetric,
  formatPeriod,
  type MarketingReport,
} from '@mos/shared';
import { formatLabel } from './report.ts';

const pct = (n: number | null) => (n === null ? '' : `${n}%`);
const val = (n: number | null) => (n === null ? '' : String(n));

/** Protect spreadsheet users from formula injection in text cells. */
function cell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function reportFileName(report: MarketingReport, ext: 'csv' | 'pdf'): string {
  const slug = report.workspace.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace';
  const when = report.period.type === 'month' ? report.period.start.slice(0, 7) : `week-${report.period.start}`;
  return `marketing-report-${slug}-${when}.${ext}`;
}

export function reportToCsv(r: MarketingReport): string {
  const rows: Array<Array<string | number | null>> = [];
  const blank = () => rows.push([]);
  rows.push(['MARKETING OS report']);
  rows.push(['Workspace', r.workspace.name]);
  rows.push(['Period', r.period.label, r.period.start, r.period.end]);
  rows.push(['Compared with', formatPeriod(r.period.previousStart, r.period.previousEnd)]);
  rows.push(['Time zone', r.workspace.timezone]);
  rows.push(['Generated', r.generatedAt, 'by', r.generatedBy]);
  if (r.demo) rows.push(['DEMO DATA', 'Every figure is sample data, not real results.']);
  blank();

  rows.push(['TARGETS']);
  rows.push(['Target', 'Scope', 'Metric', 'Source', 'Period start', 'Period end', 'Baseline', 'Target', 'Actual', 'Unit', 'Progress', 'Status', 'Previous period', 'Note']);
  for (const t of r.targets) {
    rows.push([
      t.displayName, t.scopeLabel, t.metricLabel, METRIC_ORIGIN_LABELS[t.source], t.startDate, t.endDate,
      val(t.baseline), t.targetValue, val(t.actual), t.unit, pct(t.progress), TARGET_STATUS_LABELS[t.status],
      val(t.previousActual), t.note ?? '',
    ]);
  }
  if (r.targets.length === 0) rows.push(['No targets overlap this period.']);
  blank();

  rows.push(['CONTENT PUBLISHED (calculated)']);
  rows.push(['Platform and format', 'This period', 'Previous period']);
  for (const f of r.content.byFormat) rows.push([formatLabel(f.platform, f.format), f.count, f.previous]);
  rows.push(['Total', r.content.published, r.content.previousPublished]);
  blank();

  rows.push(['TEAM (calculated)']);
  rows.push(['Person', 'Tasks completed', 'Completed with due date', 'First submitted on time', 'On-time rate', 'Revisions requested', 'Open now', 'Overdue now']);
  const teamLine = (name: string, t: MarketingReport['team']['totals']) =>
    rows.push([name, t.completed, t.withDue, t.onTime, pct(t.onTimeRate), t.revisions, t.open, t.overdue]);
  for (const p of r.team.people ?? []) teamLine(p.name, p);
  teamLine('Whole team', r.team.totals);
  blank();

  rows.push(['MANUALLY ENTERED METRICS']);
  rows.push(['Metric', 'Scope', 'This period', 'Previous period', 'Unit', 'Entries', 'Method']);
  for (const m of r.manualMetrics) rows.push([m.label, m.scopeLabel, val(m.value), val(m.previous), m.unit, m.entries, m.method]);
  if (r.manualMetrics.length === 0) rows.push(['No values were entered for this period.']);
  blank();

  rows.push(['MISSING DATA AND NOTES']);
  for (const n of r.missingData) rows.push([n]);
  blank();

  rows.push(['METRIC DEFINITIONS']);
  rows.push(['Metric', 'Unit', 'Source', 'Definition']);
  for (const d of r.definitions) rows.push([d.label, d.unit, d.source, d.definition]);

  // BOM so Excel opens the file as UTF-8.
  return '﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------
/** Standard PDF fonts only cover Western European characters. */
function safe(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/×/g, 'x')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

const A4 = { w: 595.28, h: 841.89 };
const MARGIN = 48;
const INK = rgb(0.06, 0.09, 0.16);
const MUTED = rgb(0.39, 0.45, 0.55);
const LINE = rgb(0.89, 0.91, 0.94);
const BRAND = rgb(0.15, 0.39, 0.92);

class Writer {
  page!: PDFPage;
  y = 0;
  constructor(private doc: PDFDocument, private font: PDFFont, private bold: PDFFont) {
    this.newPage();
  }

  newPage() {
    this.page = this.doc.addPage([A4.w, A4.h]);
    this.y = A4.h - MARGIN;
  }

  ensure(height: number) {
    if (this.y - height < MARGIN + 20) this.newPage();
  }

  wrap(text: string, size: number, width: number, font = this.font): string[] {
    const lines: string[] = [];
    for (const para of safe(text).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(next, size) <= width) line = next;
        else {
          if (line) lines.push(line);
          // Break very long words.
          let w = word;
          while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
            let cut = w.length - 1;
            while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > width) cut--;
            lines.push(w.slice(0, cut));
            w = w.slice(cut);
          }
          line = w;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  text(text: string, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; x?: number; width?: number; gap?: number } = {}) {
    const size = opts.size ?? 9.5;
    const font = opts.bold ? this.bold : this.font;
    const x = opts.x ?? MARGIN;
    const width = opts.width ?? A4.w - MARGIN - x;
    for (const line of this.wrap(text, size, width, font)) {
      this.ensure(size + 3);
      this.page.drawText(line, { x, y: this.y - size, size, font, color: opts.color ?? INK });
      this.y -= size + 3;
    }
    this.y -= opts.gap ?? 2;
  }

  heading(text: string) {
    // Keep a heading on the same page as the start of its section.
    this.ensure(110);
    this.y -= 10;
    this.text(text, { size: 12.5, bold: true, color: BRAND, gap: 4 });
  }

  /** A simple table; widths are fractions of the printable width. */
  table(headers: string[], rows: string[][], widths: number[], opts: { align?: Array<'left' | 'right'> } = {}) {
    const full = A4.w - MARGIN * 2;
    const cols = widths.map((w) => w * full);
    const size = 8.5;
    const draw = (cells: string[], bold: boolean) => {
      const wrapped = cells.map((c, i) => this.wrap(c, size, cols[i]! - 6, bold ? this.bold : this.font));
      const height = Math.max(...wrapped.map((l) => l.length)) * (size + 2.5) + 6;
      this.ensure(height);
      let x = MARGIN;
      wrapped.forEach((lines, i) => {
        lines.forEach((line, j) => {
          const font = bold ? this.bold : this.font;
          const right = opts.align?.[i] === 'right';
          const tx = right ? x + cols[i]! - 3 - font.widthOfTextAtSize(line, size) : x + 3;
          this.page.drawText(line, { x: tx, y: this.y - 3 - size - j * (size + 2.5), size, font, color: bold ? MUTED : INK });
        });
        x += cols[i]!;
      });
      this.y -= height;
      this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: A4.w - MARGIN, y: this.y }, thickness: 0.5, color: LINE });
    };
    // Keep the header with at least two rows.
    this.ensure((size + 8) * 3 + 10);
    draw(headers, true);
    for (const r of rows) draw(r, false);
    this.y -= 4;
  }
}

export async function reportToPdf(r: MarketingReport): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(safe(`Marketing report - ${r.workspace.name} - ${r.period.label}`));
  doc.setAuthor('MARKETING OS');
  doc.setCreationDate(new Date(r.generatedAt));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const w = new Writer(doc, font, bold);

  w.text('MARKETING OS', { size: 9, bold: true, color: BRAND });
  w.text(`Marketing report: ${r.workspace.name}`, { size: 18, bold: true, gap: 2 });
  w.text(`${r.period.label}  |  compared with ${formatPeriod(r.period.previousStart, r.period.previousEnd)}`, { size: 10.5, color: MUTED });
  const generated = new Date(r.generatedAt).toLocaleString('en-GB', {
    timeZone: r.workspace.timezone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  w.text(`Generated ${generated} (${r.workspace.timezone}) by ${r.generatedBy}. All dates use this time zone.`, { size: 8.5, color: MUTED, gap: 6 });
  if (r.demo) w.text('DEMO DATA - every figure in this report is sample data, not real results.', { size: 9.5, bold: true, color: rgb(0.71, 0.33, 0.04), gap: 6 });

  w.heading('Targets');
  if (r.targets.length === 0) w.text('No targets overlap this period.', { color: MUTED });
  else {
    w.table(
      ['Target', 'Scope', 'Period', 'Target', 'Actual', 'Progress', 'Status', 'Source'],
      r.targets.map((t) => [
        t.displayName, t.scopeLabel, formatPeriod(t.startDate, t.endDate), formatMetric(t.targetValue, t.unit),
        formatMetric(t.actual, t.unit), pct(t.progress) || '-', TARGET_STATUS_LABELS[t.status], METRIC_ORIGIN_LABELS[t.source],
      ]),
      [0.2, 0.1, 0.13, 0.12, 0.13, 0.1, 0.11, 0.11],
      { align: ['left', 'left', 'left', 'right', 'right', 'right', 'left', 'left'] },
    );
    w.text('Each target is measured over its own period. Targets are not combined into one score.', { size: 8, color: MUTED });
  }

  w.heading('Content published (calculated)');
  w.table(
    ['Platform and format', 'This period', 'Previous period'],
    [
      ...r.content.byFormat.map((f) => [formatLabel(f.platform, f.format), String(f.count), String(f.previous)]),
      ['Total', String(r.content.published), String(r.content.previousPublished)],
    ],
    [0.5, 0.25, 0.25],
    { align: ['left', 'right', 'right'] },
  );

  w.heading('Team (calculated)');
  const teamCells = (name: string, t: MarketingReport['team']['totals']) => [
    name, String(t.completed), pct(t.onTimeRate) || '-', String(t.revisions), String(t.open), String(t.overdue),
  ];
  w.table(
    ['Person', 'Completed', 'On time', 'Revisions', 'Open now', 'Overdue now'],
    [...(r.team.people ?? []).map((p) => teamCells(p.name, p)), teamCells('Whole team', r.team.totals)],
    [0.3, 0.14, 0.14, 0.14, 0.14, 0.14],
    { align: ['left', 'right', 'right', 'right', 'right', 'right'] },
  );
  w.text('Several separate measures, listed by name - not a ranking. "On time" = first submitted by the due date.', { size: 8, color: MUTED });

  w.heading('Manually entered metrics');
  if (r.manualMetrics.length === 0) w.text('No values were entered for this period.', { color: MUTED });
  else {
    w.table(
      ['Metric', 'Scope', 'This period', 'Previous', 'Entries', 'Method'],
      r.manualMetrics.map((m) => [m.label, m.scopeLabel, formatMetric(m.value, m.unit), formatMetric(m.previous, m.unit), String(m.entries), m.method]),
      [0.24, 0.16, 0.17, 0.17, 0.08, 0.18],
      { align: ['left', 'left', 'right', 'right', 'right', 'left'] },
    );
  }

  w.heading('Missing data and notes');
  for (const n of r.missingData) w.text(`-  ${n}`, { size: 9 });

  w.heading('Metric definitions');
  for (const d of r.definitions) {
    w.text(`${d.label} (${d.unit}, ${d.source.toLowerCase()})`, { size: 9, bold: true, gap: 0 });
    w.text(d.definition, { size: 8.5, color: MUTED, gap: 4 });
  }

  const pages = doc.getPages();
  pages.forEach((page, i) => {
    page.drawText(safe(`${r.workspace.name} - ${r.period.label} - page ${i + 1} of ${pages.length}`), {
      x: MARGIN, y: 24, size: 7.5, font, color: MUTED,
    });
  });
  return doc.save();
}
