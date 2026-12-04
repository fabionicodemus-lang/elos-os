import { PDFDocument, degrees, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dateBR } from './format.mjs';
import { SERIES_COLORS, barLabel, cellText, chartScale, columnValues, financialReportToSpec, tickLabel } from './spec.mjs';

// Server-side PDF of a ReportSpec, drawn to match the printed report pages
// (components/report/report-document.tsx + app/report-print.css). Used by the Elos IA.

const hex = value => rgb(...value.replace('#', '').match(/[a-f0-9]{2}/gi).map(n => parseInt(n, 16) / 255));
const C = {
  navy: hex('#16211f'), accent: hex('#008780'), accentDark: hex('#00615c'), accentSoft: hex('#e2f1ef'), ink: hex('#16211f'), muted: hex('#5f7d79'),
  line: hex('#e5eae8'), soft: hex('#f4f7f6'), ok: hex('#217a50'), okSoft: hex('#e7f3ec'), late: hex('#b8453f'), lateSoft: hex('#f7e5e3'),
  warn: hex('#946414'), warnSoft: hex('#fff3d7'), chip: hex('#edf1f1'), chipInk: hex('#58706d'), white: rgb(1, 1, 1), track: hex('#eef1f0'), paleInk: hex('#b9d4d1'), slate: hex('#58706d'),
};
const SERIES = SERIES_COLORS.map(hex);
const MM = 72 / 25.4;

let fonts;
function loadFonts() {
  const file = name => readFile(join(process.cwd(), 'node_modules/@fontsource', name));
  fonts ??= Promise.all([
    file('ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff'),
    file('ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff'),
    file('space-grotesk/files/space-grotesk-latin-600-normal.woff'),
  ]).catch(error => { fonts = undefined; throw error; });
  return fonts;
}
const clean = value => String(value ?? '').replace(/[‐-―−]/g, '-').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();

export async function renderReportPdf(spec, branding) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const bytes = await loadFonts();
  const F = { regular: await pdf.embedFont(bytes[0], { subset: true }), bold: await pdf.embedFont(bytes[1], { subset: true }), title: await pdf.embedFont(bytes[2], { subset: true }) };
  pdf.setTitle(spec.fileName); pdf.setSubject(spec.title); pdf.setAuthor(branding.companyName); pdf.setCreator('Elos OS'); pdf.setLanguage('pt-BR');
  if (branding.generatedAt) pdf.setCreationDate(new Date(branding.generatedAt));
  const landscape = spec.orientation === 'landscape';
  const W = landscape ? 841.89 : 595.28, H = landscape ? 595.28 : 841.89;
  const ML = (landscape ? 11 : 12) * MM, MT = (landscape ? 9 : 10) * MM, MB = (landscape ? 13 : 14) * MM, CW = W - ML * 2, BOTTOM = H - MB;
  const logos = [];
  for (const value of [branding.companyLogo, branding.projectLogo]) {
    const match = typeof value === 'string' && value.length < 360000 && /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    try { logos.push(match ? match[1] === 'png' ? await pdf.embedPng(match[2]) : await pdf.embedJpg(match[2]) : null); } catch { logos.push(null); }
  }
  let page, y;
  const safe = (value, font = F.regular) => [...clean(value)].map(ch => { try { font.encodeText(ch); return ch; } catch { return '?'; } }).join('');
  const width = (text, size, font = F.regular) => font.widthOfTextAtSize(safe(text, font), size);
  function text(value, x, top, size, font = F.regular, color = C.ink, align = 'left', maxWidth) {
    let s = safe(value, font);
    if (maxWidth) { while (s && font.widthOfTextAtSize(s, size) > maxWidth) s = s.slice(0, -2) + '…'; if (font.widthOfTextAtSize(s, size) > maxWidth) s = ''; }
    const w = font.widthOfTextAtSize(s, size);
    const dx = align === 'right' ? -w : align === 'center' ? -w / 2 : 0;
    page.drawText(s, { x: x + dx, y: H - top - size * 0.82, size, font, color });
    return w;
  }
  function wrap(value, maxWidth, size, font = F.regular) {
    const words = safe(value, font).split(' '), lines = []; let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) { current = candidate; continue; }
      if (current) lines.push(current);
      current = '';
      for (const ch of word) { if (font.widthOfTextAtSize(current + ch, size) > maxWidth && current) { lines.push(current); current = ''; } current += ch; }
    }
    if (current || !lines.length) lines.push(current);
    return lines;
  }
  const rect = (x, top, w, h, color, radius = 0) => page.drawRectangle({ x, y: H - top - h, width: w, height: h, color, ...(radius ? { borderRadius: radius } : {}) });
  const box = (x, top, w, h, fill, border) => page.drawRectangle({ x, y: H - top - h, width: w, height: h, color: fill, borderColor: border, borderWidth: border ? 0.5 : 0 });
  const hline = (x, top, w, color = C.line, thickness = 0.5) => page.drawLine({ start: { x, y: H - top }, end: { x: x + w, y: H - top }, thickness, color });
  const toneColor = tone => tone === 'ok' ? C.ok : tone === 'late' || tone === 'neg' ? C.late : tone === 'warn' ? C.warn : tone === 'muted' ? C.muted : tone === 'accent' ? C.accentDark : C.ink;

  function newPage(first = false) {
    page = pdf.addPage([W, H]);
    y = MT;
    if (!first) return;
    const logoW = 34 * MM, logoH = 18 * MM;
    const drawLogo = (img, right) => {
      if (!img) return false;
      const f = Math.min(logoW / img.width, logoH / img.height), w = img.width * f, h = img.height * f;
      page.drawImage(img, { x: right ? ML + CW - w : ML, y: H - y - (logoH + h) / 2, width: w, height: h });
      return true;
    };
    const nameBlock = (name, right) => {
      const parts = wrap(name, logoW, 9.5, F.bold).slice(0, 3);
      parts.forEach((l, i) => text(l, right ? ML + CW : ML, y + logoH / 2 - parts.length * 6 + i * 12, 9.5, F.bold, C.navy, right ? 'right' : 'left', logoW));
    };
    if (!drawLogo(logos[0], false)) nameBlock(branding.companyName, false);
    if (!drawLogo(logos[1], true) && branding.projectName) nameBlock(branding.projectName, true);
    const cx = ML + CW / 2, titleW = CW - logoW * 2 - 12 * MM;
    const titleLines = wrap(spec.title, titleW, 17, F.title).slice(0, 2);
    let ty = y + logoH / 2 - (titleLines.length * 19 + (spec.subtitle ? 12 : 0) + 11) / 2;
    text(spec.kicker.toUpperCase(), cx, ty, 7, F.bold, C.accent, 'center'); ty += 11;
    for (const l of titleLines) { text(l, cx, ty, 17, F.title, C.navy, 'center'); ty += 19; }
    if (spec.subtitle) text(spec.subtitle, cx, ty, 8.4, F.regular, C.muted, 'center', titleW);
    y += logoH + 3 * MM;
    hline(ML, y, CW, C.navy, 1.4);
    y += 2.4 * MM;
    if (spec.position || spec.tag) {
      let tagW = 0;
      if (spec.tag) {
        tagW = width(spec.tag.label, 7.2, F.bold) + 4.4 * MM;
        const t = spec.tag.tone ?? 'ok';
        const [bg, fg] = t === 'late' || t === 'neg' ? [C.lateSoft, C.late] : t === 'warn' ? [C.warnSoft, C.warn] : t === 'open' || t === 'muted' ? [C.chip, C.chipInk] : [C.okSoft, C.ok];
        page.drawRectangle({ x: ML + CW - tagW, y: H - y - 11, width: tagW, height: 11, color: bg, borderRadius: 5.5 });
        text(spec.tag.label, ML + CW - tagW / 2, y + 2.2, 7.2, F.bold, fg, 'center');
      }
      if (spec.position) text(spec.position, ML, y + 1.8, 7.8, F.regular, C.muted, 'left', CW - tagW - 6 * MM);
      y += 11 + 4 * MM;
    }
  }
  const ensure = height => { if (y + height > BOTTOM) newPage(); };

  function heading(title, hint, legend) {
    if (!title) return;
    ensure(30);
    rect(ML, y + 4, 3.2 * MM, 1.2 * MM, C.accent);
    const w = text(title, ML + 5.7 * MM, y, 9.6, F.title, C.navy);
    if (hint) text(hint, ML + 5.7 * MM + w + 2.5 * MM, y + 1.4, 7.6, F.regular, C.muted, 'left', CW - w - 30 * MM);
    if (legend?.length) {
      let x = ML + CW;
      for (const item of [...legend].reverse()) {
        const lw = width(item.label, 7);
        text(item.label, x, y + 2, 7, F.regular, C.muted, 'right'); x -= lw + 1.2 * MM;
        rect(x - 3 * MM, y + 2, 3 * MM, 3 * MM, item.tone === 'late' ? C.lateSoft : C.accentSoft); x -= 3 * MM + 3 * MM;
      }
    }
    y += 13 + 2.2 * MM;
  }

  function fields(block) {
    heading(block.title);
    const items = block.items.filter(item => !item.internal);
    const colW = CW / 4, rowH = 10 * MM;
    const rows = []; let row = [], used = 0;
    for (const item of items) {
      const span = item.widenWhenInternalHidden ? 4 : item.span ?? 1;
      if (used + span > 4) { rows.push(row); row = []; used = 0; }
      row.push({ ...item, span }); used += span;
    }
    if (row.length) rows.push(row);
    ensure(rows.length * rowH + 6);
    const top = y;
    box(ML, top, CW, rows.length * rowH, C.white, C.line);
    rows.forEach((r, ri) => {
      let x = ML;
      r.forEach((item, ci) => {
        const w = colW * item.span;
        if (ci > 0) page.drawLine({ start: { x, y: H - top - ri * rowH }, end: { x, y: H - top - (ri + 1) * rowH }, thickness: 0.5, color: C.line });
        text(item.label.toUpperCase(), x + 2.6 * MM, top + ri * rowH + 1.6 * MM, 6.6, F.regular, C.muted, 'left', w - 5 * MM);
        text(item.value, x + 2.6 * MM, top + ri * rowH + 1.6 * MM + 9, 8.8, F.bold, C.ink, 'left', w - 5 * MM);
        x += w;
      });
      if (ri > 0) hline(ML, top + ri * rowH, CW);
    });
    y += rows.length * rowH + 4 * MM;
  }

  function kpis(block) {
    heading(block.title, block.hint);
    const cols = Math.min(4, block.items.length), gap = 2.4 * MM, w = (CW - gap * (cols - 1)) / cols, h = 16 * MM;
    for (let i = 0; i < block.items.length; i += cols) {
      ensure(h + 4);
      block.items.slice(i, i + cols).forEach((item, j) => {
        const x = ML + j * (w + gap), tone = item.tone;
        const dark = tone === 'dark', soft = tone === 'accent';
        page.drawRectangle({ x, y: H - y - h, width: w, height: h, color: dark ? C.navy : soft ? C.accentSoft : C.white, borderColor: dark ? C.navy : soft ? C.accentSoft : C.line, borderWidth: 0.6, borderRadius: 2 * MM });
        text(item.label.toUpperCase(), x + 3 * MM, y + 2.2 * MM, 6.8, F.regular, dark ? C.paleInk : C.muted, 'left', w - 6 * MM);
        let size = 12.4; while (size > 8 && width(item.value, size, F.bold) > w - 6 * MM) size -= 0.4;
        text(item.value, x + 3 * MM, y + 2.2 * MM + 10, size, F.bold, dark ? C.white : tone === 'ok' ? C.ok : tone === 'late' || tone === 'neg' ? C.late : tone === 'warn' ? C.warn : C.navy, 'left', w - 6 * MM);
        if (item.note) text(item.note, x + 3 * MM, y + 2.2 * MM + 26, 7.2, F.regular, dark ? C.paleInk : C.muted, 'left', w - 6 * MM);
      });
      y += h + 2.4 * MM;
    }
    y += 1.6 * MM;
  }

  function progress(block) {
    ensure(22); y -= 1.2 * MM;
    page.drawRectangle({ x: ML, y: H - y - 3 * MM, width: CW, height: 3 * MM, color: C.track, borderRadius: 1.5 * MM });
    const pct = Math.max(0, Math.min(100, block.pct));
    if (pct > 0) page.drawRectangle({ x: ML, y: H - y - 3 * MM, width: Math.max(3 * MM, CW * pct / 100), height: 3 * MM, color: block.tone === 'late' ? C.late : block.tone === 'dark' ? C.navy : block.tone === 'accent' ? C.slate : C.accent, borderRadius: 1.5 * MM });
    y += 3 * MM + 1.1 * MM;
    text(block.left, ML, y, 7.4, F.regular, C.muted);
    if (block.right) text(block.right, ML + CW, y, 7.4, F.regular, C.muted, 'right');
    y += 9 + 4 * MM;
  }

  function alerts(block) {
    const n = block.items.length, gap = 2.4 * MM, w = (CW - gap * (n - 1)) / n, h = 13.5 * MM;
    ensure(h + 4); y -= 1.2 * MM;
    block.items.forEach((item, j) => {
      const x = ML + j * (w + gap), t = item.tone;
      const bg = t === 'late' ? C.lateSoft : t === 'ok' ? C.okSoft : t === 'warn' ? C.warnSoft : t === 'accent' ? C.accentSoft : C.soft;
      const fg = t === 'late' ? C.late : t === 'ok' ? C.ok : t === 'warn' ? C.warn : t === 'accent' ? C.accentDark : C.muted;
      page.drawRectangle({ x, y: H - y - h, width: w, height: h, color: bg, borderRadius: 2 * MM });
      text(item.label.toUpperCase(), x + 3 * MM, y + 1.8 * MM, 6.8, F.regular, fg, 'left', w - 6 * MM);
      text(item.value, x + 3 * MM, y + 1.8 * MM + 10, 10.4, F.bold, t === 'late' ? C.late : t === 'ok' ? C.ok : t === 'warn' ? C.warn : C.ink, 'left', w - 6 * MM);
      if (item.note) text(item.note, x + 3 * MM, y + 1.8 * MM + 24, 7.2, F.regular, C.muted, 'left', w - 6 * MM);
    });
    y += h + 4 * MM;
  }

  function table(block) {
    const cols = block.columns;
    const dense = Boolean(block.dense), size = dense ? 7.5 : 7.9, padX = 1.3 * MM, padY = dense ? 0.45 * MM : 1.15 * MM, lineH = size + 2.2;
    // Column widths: explicit fractions, otherwise by content length.
    const explicit = cols.map(c => c.width ?? null);
    let widths;
    if (explicit.every(Boolean)) { const total = explicit.reduce((a, b) => a + b, 0); widths = explicit.map(f => f / total * CW); }
    else {
      const sample = block.rows.filter(r => !('group' in r)).slice(0, 200);
      const need = cols.map((c, i) => Math.max(width(c.label.toUpperCase(), 6.4, F.bold), ...sample.map(r => Math.min(220, width(cellText(r.cells[i] ?? ''), size) + (typeof r.cells[i] === 'object' && r.cells[i]?.chip ? 10 : 0))), 18) + padX * 2);
      const fixed = explicit.reduce((a, f) => a + (f ? f * CW : 0), 0), flexTotal = need.reduce((a, n, i) => a + (explicit[i] ? 0 : n), 0);
      widths = cols.map((c, i) => explicit[i] ? explicit[i] * CW : need[i] / flexTotal * (CW - fixed));
    }
    const xs = widths.reduce((acc, w, i) => (acc.push(i ? acc[i - 1] + widths[i - 1] : ML), acc), []);
    const header = () => {
      const labels = cols.map((c, i) => wrap(c.label.toUpperCase(), widths[i] - padX * 2, 6.4, F.bold));
      const h = Math.max(...labels.map(l => l.length)) * 8 + 3 * MM;
      cols.forEach((c, i) => labels[i].forEach((l, k) => text(l, c.align === 'right' ? xs[i] + widths[i] - padX : c.align === 'center' ? xs[i] + widths[i] / 2 : xs[i] + padX, y + 1.5 * MM + k * 8, 6.4, F.bold, C.muted, c.align ?? 'left')));
      y += h; hline(ML, y, CW, C.navy, 1);
    };
    if (block.breakBefore && y > MT + 40) newPage();
    heading(block.title, block.hint, block.legend);
    ensure(40); header();
    const drawCells = (cells, tone, bold) => {
      const prepared = cells.map((cell, i) => {
        const rich = typeof cell === 'object' ? cell : { text: cell };
        const font = bold || rich.strong ? F.bold : F.regular;
        const align = cols[i]?.align ?? 'left';
        const lines = rich.chip ? [safe(rich.text, F.bold)] : wrap(rich.text, widths[i] - padX * 2, size, font);
        const sub = rich.sub ? wrap(rich.sub, widths[i] - padX * 2, 6.8) : [];
        return { rich, font, align, lines: align === 'right' ? [lines.join(' ')] : lines, sub: dense ? [] : sub, inlineSub: dense ? rich.sub : null };
      });
      const h = Math.max(...prepared.map(p => p.lines.length * lineH + p.sub.length * 8.4)) + padY * 2;
      if (y + h > BOTTOM) { newPage(); header(); }
      if (tone === 'late') rect(ML, y, CW, h, C.lateSoft); else if (tone === 'hl') rect(ML, y, CW, h, C.accentSoft); else if (tone === 'total') rect(ML, y, CW, h, C.soft);
      prepared.forEach((p, i) => {
        const x = p.align === 'right' ? xs[i] + widths[i] - padX : p.align === 'center' ? xs[i] + widths[i] / 2 : xs[i] + padX;
        const color = tone === 'muted' ? C.muted : p.rich.tone && !p.rich.chip ? toneColor(p.rich.tone) : C.ink;
        if (p.rich.chip) {
          const t = p.rich.tone ?? 'open', cw = Math.max(14 * MM, width(p.rich.text, 6.5, F.bold) + 3.2 * MM), ch = 9;
          const [bg, fg] = t === 'ok' ? [C.okSoft, C.ok] : t === 'late' || t === 'neg' ? [C.late, C.white] : t === 'warn' ? [C.warnSoft, C.warn] : t === 'accent' ? [C.accentSoft, C.accentDark] : t === 'dark' ? [C.navy, C.white] : [C.chip, C.chipInk];
          const cx = p.align === 'center' ? x : p.align === 'right' ? x - cw / 2 : x + cw / 2;
          page.drawRectangle({ x: cx - cw / 2, y: H - y - padY - ch, width: cw, height: ch, color: bg, borderRadius: 4.5 });
          text(p.rich.text, cx, y + padY + 1.8, 6.5, F.bold, fg, 'center', cw - 2);
          return;
        }
        let ty = y + padY;
        p.lines.forEach(l => { const w = text(l, x, ty, size, p.font, color, p.align); if (p.inlineSub && p.lines.length === 1) text(p.inlineSub, p.align === 'left' ? x + w + 1 : x, ty + 0.8, 6.6, F.regular, C.muted, 'left'); ty += lineH; });
        p.sub.forEach(l => { text(l, x, ty, 6.8, F.regular, C.muted, p.align); ty += 8.4; });
      });
      y += h;
      if (tone === 'total') hline(ML, y - h, CW, C.navy, 1); else hline(ML, y, CW);
    };
    if (!block.rows.length) { ensure(24); text(block.empty ?? 'Nenhum registro para os filtros selecionados.', ML + CW / 2, y + 4 * MM, 7.9, F.regular, C.muted, 'center'); y += 12 * MM; }
    for (const row of block.rows) {
      if ('group' in row) {
        if (y + 34 > BOTTOM) { newPage(); header(); }
        y += 1.6 * MM;
        const w = text(row.group, ML + padX, y, 8.8, F.bold, C.navy);
        if (row.note) text(row.note, ML + padX + w + 2.5 * MM, y + 1.4, 7, F.regular, C.muted, 'left', CW - w - 10 * MM);
        y += 11 + 0.4 * MM; hline(ML, y, CW, C.accent, 0.8);
        continue;
      }
      drawCells(row.cells, row.tone);
    }
    if (block.total) drawCells(block.total, 'total', true);
    y += 4 * MM;
  }

  function bars(block) {
    heading(block.title, block.hint);
    const max = Math.max(1, ...block.rows.flatMap(r => r.values.map(Math.abs)));
    const labelW = 38 * MM, valueW = 26 * MM, trackW = CW - labelW - valueW - 5 * MM;
    if (block.series.length > 1) { let x = ML; ensure(14); block.series.forEach((s, i) => { rect(x, y + 1, 3 * MM, 3 * MM, SERIES[i]); x += 3 * MM + 1.4 * MM; x += text(s, x, y + 1, 7.2, F.regular, C.muted) + 4 * MM; }); y += 12; }
    for (const row of block.rows) {
      const h = row.values.length * 9 + 3;
      ensure(h);
      text(row.label, ML, y + (h - 12) / 2, 7.6, F.regular, C.ink, 'left', labelW - (row.note ? width(row.note, 7.6) + 4 : 0));
      if (row.note) text(row.note, ML + labelW - 2 * MM, y + (h - 12) / 2, 7.6, F.regular, C.muted, 'right');
      row.values.forEach((v, i) => {
        const top = y + i * 9;
        page.drawRectangle({ x: ML + labelW + 3 * MM, y: H - top - 2.4 * MM - 2, width: Math.max(0.4 * MM, Math.abs(v) / max * trackW), height: 2.4 * MM, color: v < 0 ? C.late : SERIES[i], borderRadius: 0.6 * MM });
        text(barLabel(v, block.format, { currency: true }), ML + CW, top, 7.4, F.bold, C.ink, 'right');
      });
      y += h;
    }
    y += 4 * MM;
  }

  function legend(series, line) {
    let x = ML;
    series.forEach((s, i) => { rect(x, y + 1, 3 * MM, 3 * MM, SERIES[i]); x += 4.4 * MM; x += text(s, x, y + 1, 7.2, F.regular, C.muted) + 4 * MM; });
    if (line) { page.drawLine({ start: { x, y: H - y - 4.5 }, end: { x: x + 5 * MM, y: H - y - 4.5 }, thickness: 1.6, color: C.ink, dashArray: [3, 2] }); x += 6.4 * MM; text(line, x, y + 1, 7.2, F.regular, C.muted); }
    y += 12;
  }

  function axisShow(n, max) {
    const every = Math.max(1, Math.ceil(n / max));
    return i => i % every === 0 ? true : i === n - 1 && (n - 1) % every >= every * 0.6;
  }

  function ticks(scale, Y, x0, width, format, zeroDark) {
    scale.ticks.forEach(t => {
      page.drawLine({ start: { x: x0, y: H - Y(t) }, end: { x: x0 + width, y: H - Y(t) }, thickness: t === 0 && zeroDark ? 0.6 : 0.4, color: t === 0 && zeroDark ? hex('#b6c6c3') : C.track });
      text(tickLabel(t, format), x0 - 3, Y(t) - 3, 6.2, F.regular, C.muted, 'right');
    });
  }

  /** Value on top of a bar (below it when negative); rotated when the bar is too narrow. */
  function barValue(label, cx, edgeY, negative, alert, barW) {
    const size = 5.8, w = width(label, size, F.bold), color = alert ? C.late : C.ink;
    if (w <= barW + 2) {
      text(label, cx, negative ? edgeY + 1.5 : edgeY - size - 1.8, size, F.bold, color, 'center');
    } else {
      const base = negative ? edgeY + 2 + w : edgeY - 2;
      page.drawText(label, { x: cx + size * 0.35, y: H - base, size, font: F.bold, color, rotate: degrees(90) });
    }
  }

  function columns(block) {
    const chartH = (landscape ? 62 : 56) * MM, gutter = 15 * MM;
    ensure(chartH + 40); heading(block.title, block.hint); legend(block.series, block.line?.label);
    const scale = chartScale(columnValues(block));
    const X0 = ML + gutter, PW = CW - gutter;
    const top = y + 3, plotH = chartH - 17, n = Math.max(1, block.labels.length), slot = PW / n, groupW = slot * 0.72, barW = groupW / Math.max(1, block.series.length);
    const Y = v => top + scale.y(v, plotH);
    ticks(scale, Y, X0, PW, block.format, true);
    const show = axisShow(n, landscape ? 24 : 16);
    block.labels.forEach((label, i) => {
      block.series.forEach((_, s) => {
        const v = block.values[s]?.[i] ?? 0, x = X0 + slot * i + (slot - groupW) / 2 + barW * s;
        const y1 = Math.min(Y(v), Y(0)), h = Math.abs(Y(v) - Y(0));
        if (h > 0.2) page.drawRectangle({ x, y: H - y1 - h, width: Math.max(0.6, barW - 0.6), height: h, color: v < 0 && s === 0 ? C.late : SERIES[s] });
        if (v !== 0) barValue(barLabel(v, block.format), x + (barW - 0.6) / 2, Y(v), v < 0, v < 0 && s === 0, barW);
      });
      if (show(i)) text(label, X0 + slot * i + slot / 2, top + plotH + 3, 6.4, F.regular, C.muted, 'center');
    });
    if (block.line) for (let i = 1; i < block.line.values.length; i++) page.drawLine({ start: { x: X0 + slot * (i - 1) + slot / 2, y: H - Y(block.line.values[i - 1]) }, end: { x: X0 + slot * i + slot / 2, y: H - Y(block.line.values[i]) }, thickness: 1.6, color: C.ink, dashArray: [3, 2] });
    y = top + chartH - 3 + 4 * MM;
  }

  function lines(block) {
    const chartH = (landscape ? 64 : 58) * MM, gutter = 12 * MM;
    ensure(chartH + 40); heading(block.title, block.hint); legend(block.series);
    const scale = chartScale(block.values.flat().filter(v => v != null), { percent: block.format === 'percent' });
    const X0 = ML + gutter, PW = CW - gutter - 2 * MM;
    const top = y + 3, plotH = chartH - 17, n = Math.max(2, block.labels.length), step = PW / (n - 1);
    const Y = v => top + scale.y(v, plotH);
    ticks(scale, Y, X0, PW, block.format, false);
    if (block.marker) { const x = X0 + step * block.marker.index; page.drawLine({ start: { x, y: H - top }, end: { x, y: H - top - plotH }, thickness: 1, color: C.ink, dashArray: [3, 2] }); text(block.marker.label, x + 3, top + 2, 6.6, F.bold, C.ink); }
    block.values.forEach((series, s) => {
      for (let i = 1; i < series.length; i++) if (series[i] != null && series[i - 1] != null) page.drawLine({ start: { x: X0 + step * (i - 1), y: H - Y(series[i - 1]) }, end: { x: X0 + step * i, y: H - Y(series[i]) }, thickness: s === 0 ? 2 : 1.6, color: SERIES[s], ...(s >= 2 ? { dashArray: [3, 2] } : {}) });
    });
    const show = axisShow(n, landscape ? 22 : 14);
    block.labels.forEach((label, i) => { if (show(i)) text(label, X0 + step * i, top + plotH + 3, 6.4, F.regular, C.muted, i === 0 ? 'left' : i === n - 1 ? 'right' : 'center'); });
    y = top + chartH - 3 + 4 * MM;
  }

  function notes(block) {
    if (!block.items.length) return;
    heading(block.title);
    for (const note of block.items) {
      const wrapped = wrap(note, CW - 4 * MM, 7.3);
      ensure(wrapped.length * 9.5 + 2);
      text('•', ML + 1, y, 7.3, F.regular, C.muted);
      wrapped.forEach(l => { text(l, ML + 4 * MM, y, 7.3, F.regular, C.muted); y += 9.5; });
      y += 0.8 * MM;
    }
    y += 3 * MM;
  }

  function signatures(block) {
    const n = block.items.length, gap = 12 * MM, w = (CW - gap * (n - 1)) / n;
    ensure(30 * MM); y += 14 * MM;
    block.items.forEach((item, i) => {
      const x = ML + i * (w + gap);
      hline(x, y, w, C.muted, 0.6);
      text(item.label, x + w / 2, y + 1.4 * MM, 7.6, F.bold, C.ink, 'center', w);
      if (item.detail) text(item.detail, x + w / 2, y + 1.4 * MM + 10, 7, F.regular, C.muted, 'center', w);
    });
    y += 22 + 4 * MM;
  }

  newPage(true);
  for (const block of spec.blocks) {
    if (block.type === 'fields') fields(block);
    else if (block.type === 'kpis') kpis(block);
    else if (block.type === 'progress') progress(block);
    else if (block.type === 'alerts') alerts(block);
    else if (block.type === 'table') table(block);
    else if (block.type === 'bars') bars(block);
    else if (block.type === 'columns') columns(block);
    else if (block.type === 'lines') lines(block);
    else if (block.type === 'notes') notes(block);
    else if (block.type === 'signatures') signatures(block);
  }
  const pages = pdf.getPages();
  const footer = [branding.companyName, branding.projectName, spec.title, `Emitido em ${dateBR(branding.issuedOn ?? new Date().toISOString())}`, 'Elos OS'].filter(Boolean).join(' · ');
  pages.forEach((p, i) => {
    page = p;
    const top = H - MB + 3 * MM;
    text(footer, ML, top, 7, F.regular, C.muted, 'left', CW - 30 * MM);
    text(`Página ${i + 1} de ${pages.length}`, ML + CW, top, 7, F.regular, C.muted, 'right');
  });
  return { bytes: await pdf.save(), pages: pages.length };
}

/** Elos IA financial reports: same visual standard as every printed report. */
export async function renderFinancialPdf(report, branding) {
  const issuedOn = (branding.generatedAt ? new Date(branding.generatedAt) : new Date()).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const fileName = branding.fileName ?? [report.title, report.party, branding.scope, issuedOn].filter(Boolean).join(' - ');
  const spec = financialReportToSpec(report, { scope: branding.scope, fileName });
  return renderReportPdf(spec, { companyName: branding.companyName, projectName: branding.projectName ?? branding.scope, companyLogo: branding.companyLogo, projectLogo: branding.projectLogo, issuedOn, generatedAt: branding.generatedAt });
}
