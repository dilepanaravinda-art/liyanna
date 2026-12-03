# Accounting mapping audit — 3 December 2026

Current FINBASE main was inspected through the connected repository. The scoped LIYANNA review service requires sales.write permission, company scope, matching company currency and an active income account mapping. The preview still marks issuance, currency/precision, customer/name, due date, revenue category and tax-account requirements as review issues; it returns postingAuthorized=false and mappingPersisted=false.

LIYANNA's separate issuance record is now implemented, but this does not modify FINBASE's receiver contract or verify external ownership. No production customer, income or tax account was selected or changed during this audit. The current review destination's category string is a proposed reference, not verified accounting evidence.

Next implementation must resolve customer, income, receivables and tax references inside FINBASE's authenticated target-company scope, bind the result to the exact issuance and account/mapping revisions, fail after deactivation/revocation, and require explicit posting approval. Account selection, tax treatment, reversal and reconciliation still require verified business configuration. Keep the transport review-only until those checks pass. The backup increment does not enable posting or alter FINBASE source.
