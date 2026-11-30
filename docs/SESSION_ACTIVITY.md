# Session inactivity

The server owns the 30-minute inactivity deadline, scoped to the JWT session ID and user. `sync_app_session_activity` validates the live `auth.sessions` row, locks its private activity record, checks expiry before accepting activity, and returns only status and remaining milliseconds. Polling, reloads and token refreshes do not renew the deadline. Expired sessions cannot be revived; a new login has a new session identity.

The browser uses a monotonic clock for the warning/countdown only. It does not read historical localStorage expiry markers or sign out based on the workstation clock. Trusted input is coalesced; pointer movement is included. A network failure preserves credentials and locks content when the last confirmed deadline is reached, pending another server check. Only confirmed expiry/revocation signs out the current session. An old tab must match the current session before it can act.

An authenticated, authorized eObra preparation/promotion request records activity before each batch. Waiting for this work to complete is active use, including when the tab is in the background. Once processing stops, the ordinary idle deadline applies. Business authorization and tenant RLS remain independent and unchanged.

## Deployment

Apply `20261130141238_server_session_activity.sql` before deploying the application. The private table contains only session metadata and is deleted with its Auth session. Existing sessions receive their initial deadline on first contact with the new control; later reloads preserve it. Refresh existing Elos tabs after rollout so they stop running the obsolete browser controller.

The premature logout observed during AR migration was 14 minutes after login. The old code allowed workstation clock rollback or unavailable initial storage to cause immediate expiry and did not count import work. The exact browser condition that triggered that historical logout was not logged. This change removes those client-side expiry paths and adds server-authoritative checks.

Validation: `node --test tests/security/idle-*.test.mjs`; the database suite executes the migration in isolated PostgreSQL (PGlite), and action/component/import suites exercise the actual compiled application modules with controlled adapters.
