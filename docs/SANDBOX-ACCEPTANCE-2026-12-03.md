# Controlled cross-product sandbox acceptance — 3 December 2026

## Result

Actual HTTPS delivery passed all 14 checks on a separate empty PostgreSQL 17 project and two dedicated Vercel sandbox projects. No production data was copied and no existing product deployment, main branch or production database was changed.

- source_totals
- https_delivery_staged
- durable_terminal_no_resend
- remote_exact_retry
- remote_payload_conflict
- old_credential_rejected
- rotated_credential_accepted
- credential_revocation
- source_revocation_no_network
- receiver_mapping_revocation
- receipt_persisted
- one_staged_zero_journals
- restricted_database_identities
- worker_direct_read_denied

Independent database queries confirmed one staged dispatch, one received event, zero journal entries, no active source mapping and zero usable delivery credentials after revocation. The final short-lived credential row remains invalidated by its revoked mapping. Raw credentials and passwords are excluded from source, logs, URLs and evidence output.

## Isolation and identities

Supabase development branching was unavailable on this account (Pro required). The authorized alternative is dedicated Neon project red-sea-08015402, liyanna-finbase-sandbox-20261203, database integration_sandbox. It began empty. LIYANNA schema/destination/preparation/dispatch migrations and FINBASE migrations 001–021 were installed there only. A minimal auth.users/auth.uid shim supplies synthetic JWT claims for LIYANNA SQL; this is not actual Supabase password login. Both runtime logins have no superuser, BYPASSRLS, CREATEDB or CREATEROLE privileges. The worker has dispatcher membership only; the receiver has finbase_runtime membership only. Direct worker reads of preparation payloads were denied.

The receiver is a standalone bearer-authenticated endpoint. The separate administrative controller is protected by Vercel Authentication on all deployments. It must never be promoted as a public customer application. Final receiver deployment: dpl_7VUPQGdYMwL9xC2dxmXqYS9wrXAG. Final controller deployment: dpl_FLbjA36C5NzESahLfTgMRnqBSWqR.

Private reproducible harness: https://github.com/dilepanaravinda-art/finbase/tree/e747cbffa9e060b305f3e46ebe791494775da031/sandbox/liyanna-20261203

That private source contains the actual copied sender/receiver modules, esbuild configuration, source hashes and EVIDENCE.json. It is intentionally not copied into the public LIYANNA repository. This document and sandbox-acceptance-evidence.json contain only non-secret identifiers and results. Production SaaS continues at https://liyanna-preview.vercel.app.

## Limits and next release gates

The receiver proved scoped service authentication and source binding for synthetic records, not external source ownership or invoice issuance. SourceOwnershipVerified and postingAuthorized remained false. No FINBASE invoices, payments, journals or other financial transactions were posted. The successful path is staged review only.

Next: real owner sign-in/recovery and cross-session cloud acceptance; verified customer/income/tax mappings; an approved issuance lifecycle; production-specific credential provisioning, monitoring and backup coverage; then a named pilot. Production delivery remains disabled and the production ledger migration remains unapplied. Do not infer public launch readiness from this sandbox result.
