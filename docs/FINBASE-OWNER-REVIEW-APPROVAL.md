# Owner review approval — 3 December 2026

This feature records owner consent for a cloud review preparation. Approval never marks an invoice issued, enables delivery, verifies external ownership, or authorizes accounting posting. Existing review-file preparation and sandbox delivery retain their review-only meaning.

## Behaviour

In Integrations → Cloud review events, check an event’s approval, confirm the exact cloud invoice/customer/destination, and approve its review. The database derives the actor from auth.uid(), locks the business and source records, and compares the entire invoice payload plus exact destination revision/configuration. It snapshots the full customer record. Changes to source, customer, destination or current owner make the approval stale when checked. Deletion of a source/customer also makes it stale. Confirmation is required separately for approval and revocation. Exact retries reuse the same audit record. Revocation appends a second immutable record and permanently prevents reapproval of the same preparation; use a new invoice revision for a new review.

Only the current cloud owner can read or change consent through the scoped RPC. Staff, foreign businesses and anonymous callers are denied. Authenticated users and the dispatcher cannot insert, update or delete audit records directly. Source customer addresses must match the invoice before approval. Historical events can still be downloaded after revocation; this control does not recall files or retract a FINBASE receipt. It is not yet enforced by the separate inactive sender and must not be interpreted as a delivery grant.

## Migration and recovery

Additive migration: database/migrations/20261203100000_finbase_owner_review_approval.sql. It adds one RLS table and one owner-scoped security-definer RPC. It depends on the existing business/customer/document, destination and preparation schemas, not the proposed production dispatcher migration. It changes no existing document or event data. The older application remains compatible. Roll back the application to the previous deployment if needed; retain the additive table and its audit records rather than deleting consent history. Device JSON backups do not cover these cloud records; include the approval table in server backups before a customer pilot.

## Validation and limits

Local release checks, TypeScript, 277 automated tests (142 Node and 135 Vitest), production build and runtime smoke passed. The database suite includes ten new approval tests covering duplicate requests, confirmation, stale payload/customer/destination, changed ownership, revocation and role/tenant isolation. Six new client boundary tests reject invalid scope and any claim of issuance/posting. Browser acceptance also exercises approval, reload, revocation and separate confirmations using synthetic Auth/RPC fixtures. Local browser launch was unavailable because the installed Chromium wrapper had no binary; downloading Playwright Chromium was denied by the network. The repository browser CI is the browser validation gate.

Real-owner acceptance remains pending at passkey identity verification. Verified tax/customer/income account mappings, an actual issued-invoice lifecycle, reversal/reconciliation and public customer readiness remain separate work.
