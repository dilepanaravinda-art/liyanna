# LIYANNA next plan — 3 December 2026

## Completed sandbox acceptance

The previously inactive sender and ledger were provisioned in an isolated empty database with restricted identities and a dedicated HTTPS receiver. All 14 actual integration checks passed: dispatch, durable receipt, exact retry, conflict handling, credential rotation/revocation, source/mapping revocation, no network call after source revocation, and zero journal entries. No production data was copied or production delivery activated. See SANDBOX-ACCEPTANCE-2026-12-03.md and sandbox-acceptance-evidence.json.

## 1. Real-account acceptance

Complete actual LIYANNA and FINBASE owner sign-in/recovery, verify source ownership and target company membership, then test two-session cloud editing and multilingual PDF appearance. The sandbox used synthetic database identities and JWT claims; it did not verify passwords or external account ownership.

## 2. Issuance and accounting controls

Owner review consent is now deployed to the protected preview with exact-snapshot approval/revocation and audit history; see FINBASE-OWNER-REVIEW-APPROVAL.md. This remains review-only and does not establish issuance, delivery permission or verified accounting mappings.

The protected preview now implements owner-confirmed immutable issuance snapshots, unique document/number reservations, retained void reasons, checksummed downloads and independent paginated history; see INVOICE-ISSUANCE.md. The current FINBASE review prerequisites were audited; see ACCOUNTING-MAPPING-AUDIT.md. Verify customer, income and tax accounts next, bound to exact issuance and mapping revisions. Develop controlled posting/reversal and reconciliation only after those rules pass. Transport events remain review-only with sourceOwnershipVerified=false and postingAuthorized=false; the separate issuance record is not a posting grant.

## 3. Production-specific operations

The owner review approval and issuance/history migrations are applied; the separate dispatch ledger remains unapplied in production. Review that dispatch migration and a restricted worker identity, install separately scoped short-lived credentials, add owner-visible delivery history/alerts and complete off-site retention and identity/file recovery. Owner-only snapshots and isolated recovery of cloud records are now implemented; see CLOUD-RECORDS-RECOVERY.md. Optional transport status/receipt/attempt summaries are archived without leases and are not reactivated on restore. Keep production delivery disabled until acceptance. The production ledger migration has not been applied.

## 4. Selected pilot

Decide customer-facing access, onboard named businesses/admins, capture acceptance and support outcomes, then consider public launch. An isolated sandbox pass is not a production release approval.

SaaS: https://liyanna-preview.vercel.app
Private sandbox source: https://github.com/dilepanaravinda-art/finbase/tree/e747cbffa9e060b305f3e46ebe791494775da031/sandbox/liyanna-20261203
