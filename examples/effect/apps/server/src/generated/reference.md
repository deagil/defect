# API reference

Generated from `actions/`. Do not edit by hand.

## errors.list

Unexpected errors, one group per fingerprint (error type and where it was thrown), most recent first. Pass a fingerprint to get its latest occurrences with stack and context. Each occurrence's requestId matches dstack.action_log.request_id, and traceId the trace.

- kind: read
- auth: session
- permission: errors.read
- events: none

## health.get

Return API health.

- kind: read
- auth: public
- permission: none
- events: none

## invoices.approve

Approve an open invoice and start its payout.

- kind: write
- auth: session
- permission: invoices.approve
- events: invoices.approved

## invoices.markPaid

Record that an approved invoice was paid.

- kind: write
- auth: session
- permission: invoices.mark-paid
- events: invoices.paid
