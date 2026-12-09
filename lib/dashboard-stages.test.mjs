import test from 'node:test';
import assert from 'node:assert/strict';
import { groupDashboardStages } from './dashboard-stages.mjs';

test('ten services under one budget parent remain ten ordered dashboard stages', () => {
  const names = ['Fundação', 'Estrutura', 'Alvenaria', 'Elétrica', 'Revestimentos', 'Pintura', 'Hidrossanitárias', 'Esquadrias', 'Impermeabilização', 'Entrega'];
  const services = names.map((description, index) => ({ id: `s${index}`, code: `D03-${String(index + 1).padStart(2, '0')}`, description, group_code: 'D03' }));
  const activities = services.map((service, index) => ({ id: `a${index}`, service_id: service.id, code: service.code, name: service.description, sort_order: index + 1, record_status: 'active', progress_percent: index < 2 ? 100 : 0 }));
  const rows = groupDashboardStages([...activities].reverse(), services);
  assert.equal(rows.length, 10);
  assert.deepEqual(rows.map(row => row.label), services.map(service => `${service.code} · ${service.description}`));
  assert.equal(rows[9].activities[0].progress_percent, 0);
});

test('same service at multiple locations stays grouped; inactive rows are excluded', () => {
  const base = { service_id: 's', code: '01', name: 'Estrutura', sort_order: 1, record_status: 'active' };
  const rows = groupDashboardStages([{ ...base, id: 'floor1' }, { ...base, id: 'floor2' }, { ...base, id: 'inactive', record_status: 'inactive' }], [{ id: 's', code: 'EST', description: 'Estrutura' }]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].activities.map(row => row.id), ['floor1', 'floor2']);
});

test('unlinked activities retain individual schedule labels', () => {
  const rows = groupDashboardStages(['Fundação', 'Entrega'].map((name, i) => ({ id: `a${i}`, service_id: null, code: String(i + 1), name, sort_order: i, record_status: 'active' })), []);
  assert.deepEqual(rows.map(row => row.label), ['1 · Fundação', '2 · Entrega']);
});
