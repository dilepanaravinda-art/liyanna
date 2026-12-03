# Cloud record snapshots and isolated recovery — 3 December 2026

## Feature

Backup & team now offers an owner-only Cloud records backup panel. Create a snapshot after syncing the workspace, reload saved snapshots and download a checksum-verified JSON archive. Creation uses a stable request UUID so an uncertain response can retry the original snapshot without duplicating it. Stored snapshots are immutable through browser roles; up to ten snapshots per business are retained. Each canonical snapshot is limited to 50 MB and 50,000 rows per record category. Larger datasets require an administrator database backup; oversized requests save no partial snapshot.

A database transaction locks the business while capturing the cloud workspace plus destinations, destination audit, prepared review events, owner approval history, issued invoices and void records. All nine tables have a count manifest. If the optional dispatch schema is installed, one SQL statement captures consistent status/receipt/attempt summaries without live leases or lease tokens. Normal credential/configuration tables are not exported. The database and client independently verify the exact UTF-8 canonical payload and SHA-256 digest before download. The hash checks integrity, not external authorship.

The new backup is separate from the existing device/workspace backup format. It includes inline logo data stored in the workspace but excludes authentication/passwords/sessions, team permission grants, separately stored object files, service credentials, delivery activation and prior backup copies. These exclusions must be handled separately before a complete disaster-recovery or customer-launch claim.

## Access and recovery boundaries

The public snapshot RPC checks the current cloud owner under a business lock. Staff, outsiders and anonymous callers cannot list/read/create snapshots. There are no browser table grants or direct table-read policies. Users cannot insert, update or delete stored snapshots directly. Downloading remains scoped to both the business and backup ID.

The restore function is SECURITY INVOKER, has no anonymous/authenticated execute grant, and rejects databases whose names do not match liyanna_recovery_[a-z0-9_]+. It requires an empty target business dataset, the original digest, a supported format, complete table manifests, matching business IDs, exact target column sets and valid relational constraints. It never overwrites existing data. A failure rolls back the entire restore. It restores the nine core tables only; transport summaries remain archived, and worker state, credentials, membership grants and sign-in identities are not recreated or activated.

Administrators must independently provision/reconcile the required owner/document-creator Auth UUIDs in the target. Restore does not create real accounts or translate ownership. The native drill uses temporary placeholder IDs in an isolated Auth shim for synthetic fixtures only. These are not sign-in accounts and must never be used as a real-account recovery method.

## Operator runbook

1. Download the owner's verified cloud-records-export JSON. Keep the canonical string and its SHA-256 metadata unchanged. Keep the archive private.
2. Provision a separate empty database named liyanna_recovery_<suffix>. Install the same baseline and review destination, preparation, approval, issuance and records-backup migrations. Do not run database/restore.sql in an existing product database.
3. Reconcile the required Auth UUIDs through the approved identity process. Do not copy passwords, sessions or grant records from the archive.
4. As the database administrator, call public.liyanna_restore_records_isolated(canonical,sha256) with bound text parameters. Browser roles cannot call it.
5. Verify table counts, stored source checksums, issued/voided status, tenant policies and owner access. Recover separately stored files and identity configuration independently.
6. Review archived transport receipts and reconcile remotely before any later activation. Provision fresh scoped credentials separately. No restore action enables delivery or posting.
7. Promote or merge recovered data only through a separately reviewed recovery plan. This function intentionally cannot restore into an occupied application database.

For a synthetic drill, database/tests/cloud-records-capture-drill.sql creates a temporary function that returns an archive after rolling back all source fixtures. In a separately named recovery database, database/tests/cloud-records-restore-drill.sql verifies exact restored rows, damaged-archive rejection, failed-restore atomicity and retained void status, then rolls back all target fixtures. Use these scripts only for their named synthetic fixture; they are not production import tools.

## Evidence so far

Local release checks, TypeScript, 312 automated tests (142 Node and 170 Vitest), production build and runtime smoke passed. Seven new database tests cover immutable capture, complete restoration into an independent PGlite database with the required name, checksum/scope/schema/count rejection, transaction atomicity, owner/staff/anonymous isolation, retry retention limits and lease-free transport archives. Six client tests cover scoped requests, integrity, metadata limits and safe errors.

An actual PostgreSQL drill also passed between integration_sandbox and a separate empty liyanna_recovery_20261203 database in Neon project red-sea-08015402. All nine restored tables matched the captured rows exactly; a voided issuance remained voided, altered checksums were rejected, failed restores rolled back atomically and no credentials or transport state were restored. Independent SQL confirmed zero target businesses, issuance/void rows, placeholders and snapshots after rollback. GitHub browser acceptance and protected preview deployment are the remaining gates for this source revision.

Real owner sign-in/passkey acceptance, external account ownership, accounting account mappings, independent off-site retention and complete identity/file recovery remain open. Financial posting and production dispatch remain disabled.
