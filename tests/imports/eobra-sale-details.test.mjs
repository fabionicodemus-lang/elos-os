import assert from 'node:assert/strict';
import test from 'node:test';
import { readEobraSaleDetails } from '../../lib/eobra-import/sale-details.mjs';

test('keeps all buyers and units, excluding empty eObra entry rows', () => {
  const result = readEobraSaleDetails({ number: '123', tables: [
    { headers: ['', 'Compradores'], rows: [['', ''], ['', 'Comprador A'], ['', 'Comprador B']] },
    { headers: ['', 'Unidades', 'Valor'], rows: [['', '', '">\nR$'], ['', 'Ap 801', 'R$\n100.000,00'], ['', 'Ap 802', 'R$\n200.000,00']] },
  ] });
  assert.equal(result.number, '123');
  assert.deepEqual(result.tables[0].rows, [['Comprador A'], ['Comprador B']]);
  assert.deepEqual(result.tables[1].rows, [['Ap 801', 'R$\n100.000,00'], ['Ap 802', 'R$\n200.000,00']]);
});

test('preserves commission amounts, dates, negative payables and zero balances exactly', () => {
  const result = readEobraSaleDetails({ tables: [
    { headers: ['', 'Comissionados', 'Observação', 'Vencimento', 'Valor comissão'], rows: [['', 'Corretor A', 'Dividida', '19/03/2026', 'R$\n17.500,00'], ['', 'Corretor B', '', '', 'R$\n0,00']] },
    { headers: ['', 'Título', 'Valor original', 'Valor atualizado', 'Valor pago', 'Saldo'], rows: [['', '872', 'R$\n-17.500,00', 'R$\n-17.500,00', 'R$\n-17.500,00', 'R$\n0,00']] },
  ] });
  assert.deepEqual(result.tables[0].rows, [['Corretor A', 'Dividida', '19/03/2026', 'R$\n17.500,00'], ['Corretor B', '', '', 'R$\n0,00']]);
  assert.deepEqual(result.tables[1].rows, [['872', 'R$\n-17.500,00', 'R$\n-17.500,00', 'R$\n-17.500,00', 'R$\n0,00']]);
});

test('never assumes missing sections, invents a principal, or includes internal form fields', () => {
  assert.equal(readEobraSaleDetails(null), null);
  assert.equal(readEobraSaleDetails({ tables: [{ headers: ['Unexpected'], rows: [['private']] }] }), null);
  const result = readEobraSaleDetails({ inputs: [
    { name: 'construction.sale.observation', value: 'Contrato 450 mil; parcelas conforme origem.' },
    { name: 'construction.sale.sale_id', value: 'internal id' },
  ], tables: [{ headers: ['Comissionados'], rows: [] }] });
  assert.deepEqual(result.fields, [{ label: 'Observação', value: 'Contrato 450 mil; parcelas conforme origem.' }]);
  assert.deepEqual(result.tables[0].rows, []);
});

test('handles malformed capture fragments without failing the sale page', () => {
  const result = readEobraSaleDetails({ inputs: [null], tables: [null, { headers: [null, 'Compradores'], rows: [null, 'bad', ['', 'A']] }] });
  assert.deepEqual(result.tables[0].rows, [['A']]);
});
