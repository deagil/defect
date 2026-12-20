# API reference

Generated from `actions/`. Do not edit by hand.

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
