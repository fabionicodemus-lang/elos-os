'use strict';
const { createHash } = require('node:crypto');
const hash = b => createHash('sha256').update(b).digest('hex');
const assert = (v, m) => { if (!v) throw new Error(m); };

async function run() {
  const env = process.env;
  const config = JSON.parse(env.XML_UPLOAD_CONFIG || '{}');
  const { company_id, project_id, batch_key, count, manifest_sha256 } = config;
  assert(/^[0-9a-f-]{36}$/.test(company_id || '') && /^[0-9a-f-]{36}$/.test(project_id || ''), 'Invalid scope');
  assert(Number.isInteger(count) && count > 0 && count <= 500, 'Invalid row count');
  assert(/^[0-9a-f]{64}$/.test(manifest_sha256 || ''), 'Missing manifest hash');
  const base = new URL(env.SUPABASE_URL);
  assert(base.protocol === 'https:' && base.hostname === 'uqxflulrjdnhzrhptyla.supabase.co', 'Unexpected database host');
  const credentials = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };
  assert(env.SUPABASE_SERVICE_ROLE_KEY?.length > 100, 'Missing server credential');
  const request = (path, options = {}) => fetch(new URL(path, base), { ...options, headers: { ...credentials, ...options.headers }, signal: AbortSignal.timeout(60000) });
  const filter = new URLSearchParams({ company_id: `eq.${company_id}`, project_id: `eq.${project_id}`, batch_key: `eq.${batch_key}`, order: 'access_key.asc', limit: String(count + 1) });
  const response = await request(`/rest/v1/integration_xml_original_uploads?${filter}`);
  assert(response.ok, `Queue read failed ${response.status}`);
  const rows = await response.json();
  assert(rows.length === count, 'Unexpected row count');
  const manifest = rows.map(r => `${r.access_key}:${r.xml_sha256}:${r.file_size}:${r.storage_path}\n`).join('');
  assert(hash(manifest) === manifest_sha256, 'Manifest mismatch');
  const keys = new Set();
  for (const r of rows) {
    assert(r.company_id === company_id && r.project_id === project_id && r.batch_key === batch_key, 'Scope mismatch');
    assert(/^[0-9]{44}$/.test(r.access_key) && !keys.has(r.access_key), 'Invalid or duplicate key'); keys.add(r.access_key);
    assert(r.storage_bucket === 'electronic-invoice-xml', 'Unexpected bucket');
    assert(r.storage_path === `${company_id}/${project_id}/${r.access_key}-${r.xml_sha256.slice(0, 12)}.xml`, 'Unexpected path');
    const body = Buffer.from(r.body_base64, 'base64');
    assert(body.length === Number(r.file_size) && body.length <= 5242880 && hash(body) === r.xml_sha256, 'Original file hash mismatch');
  }
  let next = 0, uploaded = 0, verified = 0;
  async function worker() {
    while (next < rows.length) {
      const r = rows[next++];
      const path = `/storage/v1/object/${r.storage_bucket}/${r.storage_path}`;
      const body = Buffer.from(r.body_base64, 'base64');
      const existing = await request(path);
      if (existing.ok) {
        assert(hash(Buffer.from(await existing.arrayBuffer())) === r.xml_sha256, 'Existing object differs');
      } else {
        assert(existing.status === 400 || existing.status === 404, `Object lookup failed ${existing.status}`);
        const missing = await existing.json().catch(() => ({}));
        assert(existing.status === 404 || /not.?found/i.test(String(missing.error || missing.message || '')), 'Object lookup was not a missing object');
        const put = await request(path, { method: 'POST', headers: { 'content-type': 'application/xml', 'x-upsert': 'false' }, body });
        assert(put.ok, `Upload failed ${put.status}`);
        uploaded++;
      }
      const check = await request(path);
      assert(check.ok && hash(Buffer.from(await check.arrayBuffer())) === r.xml_sha256, 'Downloaded object hash mismatch');
      const update = await request(`/rest/v1/integration_xml_original_uploads?id=eq.${r.id}&company_id=eq.${company_id}&project_id=eq.${project_id}&batch_key=eq.${encodeURIComponent(batch_key)}`, { method: 'PATCH', headers: { 'content-type': 'application/json', Prefer: 'return=representation' }, body: JSON.stringify({ status: 'uploaded', storage_verified_at: new Date().toISOString(), processing_error: null, updated_at: new Date().toISOString() }) });
      assert(update.ok, `Queue update failed ${update.status}`);
      const changed = await update.json();
      assert(changed.length === 1 && changed[0].xml_sha256 === r.xml_sha256, 'Queue update was not exact');
      verified++;
      if (verified % 20 === 0) console.log(JSON.stringify({ event: 'progress', verified, count }));
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  console.log(JSON.stringify({ event: 'completed', count, uploaded, verified, manifest_sha256 }));
}

run().catch(e => { console.error(JSON.stringify({ event: 'failed', error: e.message })); process.exitCode = 1; });
