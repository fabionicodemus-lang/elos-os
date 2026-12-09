# Original XML transport

This private, one-shot job uploads user-supplied original invoice bytes from a service-only queue to the existing private electronic-invoice-xml bucket. It does not promote invoices, create payables, approve documents or change stock.

Run only in a separate private service with no domains, no listeners, no cron and restart policy NEVER. Credentials must be environment references to server-side Supabase variables; never copy their values into files, logs, browser code or version control. XML_UPLOAD_CONFIG pins company_id, project_id, batch_key, expected count and manifest_sha256. XML_UPLOAD_SCRIPT_BASE64 is the base64 encoding of upload-xml-originals-once.cjs. Never put XML bytes or private plan data in Git.

Before upload, the job validates every scope, key, path, count, original byte hash and aggregate manifest. Existing objects must match exactly; uploads never upsert. Every object is downloaded and hashed after upload before marking its queue row uploaded. Logs contain counts only. A completed job exits and stops; clear its credential references after completion without redeploying. The existing Koper mirror configuration and schedule must remain unchanged.

DDL: supabase/migrations/20261209122012_integration_private_xml_original_uploads.sql. RLS is enabled; public, anon and authenticated have no table privileges; only service_role may read or write the queue. Native promotion is a separate guarded transaction after verification. Test syntax with node --check scripts/integrations/upload-xml-originals-once.cjs.
