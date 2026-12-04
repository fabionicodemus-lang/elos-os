import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PDFDocument } from 'pdf-lib';
import { renderReportPdf } from '../../lib/reports/pdf.mjs';
import { barLabel, chartScale, tickLabel } from '../../lib/reports/spec.mjs';
import { shortValue } from '../../lib/reports/format.mjs';
import { loadTsx } from '../helpers/tsx.mjs';
import { specs, branding } from './fixtures/samples.mjs';

const { ReportDocument } = loadTsx('components/report/report-document.tsx');
const text = html => html.replace(/<[^>]+>/g, ' ');

test('chart scales use round ticks that include zero and negatives', () => {
  const s = chartScale([-2.4e6, 1.3e6]);
  assert.ok(s.ticks.includes(0));
  assert.ok(s.min <= -2.4e6 && s.max >= 1.3e6);
  assert.deepEqual(chartScale([10, 64], { percent: true }).ticks, [0, 25, 50, 75, 100]);
  assert.equal(tickLabel(50, 'percent'), '50%');
});

test('valores das barras: até 5 dígitos inteiros, acima disso K e M', () => {
  assert.equal(shortValue(85320.4), '85.320');
  assert.equal(shortValue(452300), '452K');
  assert.equal(shortValue(999600), '1M');
  assert.equal(shortValue(-2_400_000, { currency: true }), '-R$ 2,4M');
  assert.equal(barLabel(62.4, 'percent'), '62,4%');
  assert.equal(barLabel(1_250_000, 'money', { currency: true }), 'R$ 1,3M');
});

for (const [name, spec] of Object.entries(specs)) {
  test(`relatório "${name}" sai no padrão em tela e em PDF`, async () => {
    assert.ok(spec.fileName && !/[\\/:*?"<>|]/.test(spec.fileName), 'nome do arquivo válido');
    assert.ok(spec.title && spec.blocks.length > 0);
    const html = renderToStaticMarkup(React.createElement(ReportDocument, { spec, branding }));
    const visible = text(html);
    for (const bad of ['NaN', 'undefined', 'Infinity', '[object Object]', 'null']) assert.ok(!visible.includes(bad), `"${bad}" aparece no relatório ${name}`);
    assert.ok(!/\(s\)|\(is\)|\(ões\)/.test(visible), `plural improvisado no relatório ${name}`);
    const out = await renderReportPdf(spec, branding);
    const pdf = await PDFDocument.load(out.bytes);
    assert.ok(pdf.getPageCount() >= 1);
    assert.equal(pdf.getTitle(), spec.fileName);
  });
}
