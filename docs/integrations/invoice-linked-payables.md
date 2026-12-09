## Reusing linked financial titles

Approving an invoice that already has a linked payable now reuses that exact title rather than inserting a second expense with an nfe source ID. The internal SECURITY INVOKER helper validates company, project, invoice, installment, supplier, exact amount, due date and open/paid state. It locks and returns the payable without changing balances, payment status or metadata; direct execution is revoked from public, anon and authenticated. The existing approval RPC retains its permission, status, mapping, divergence and balance checks.

The three-way veto runs AFTER UPDATE OF status. Its existing calculation updates the same invoice header, which raised PostgreSQL 27000 in a BEFORE trigger. The AFTER trigger keeps the veto atomic: a blocked match raises and rolls the complete approval back. Its checks and settings are unchanged.

Regression SQL: scripts/integrations/test-invoice-payable-reuse.sql. It begins a transaction and always ends in ROLLBACK. The harness must insert SET LOCAL test.company_id, test.project_id and test.actor_id immediately after BEGIN. The actor must already hold invoice approval permission. All synthetic fixture rows and waivers are uncommitted and rolled back. The test verifies an existing paid title is reused without altering any payment metadata, ordinary approval creates exactly one title, and a direct status change with unwaived three-way mismatches remains blocked. Separate migration-import tests reject wrong-project and wrong-amount links and verify client roles cannot execute the internal helper.

No user-specific financial data or IDs belong in these files. The private migration evidence stores exact source rows and before/after results separately.
