# API reference

Generated from `actions/`. Do not edit by hand.

## errors.list

Unexpected errors, one group per fingerprint (error type and where it was thrown), most recent first. Pass a fingerprint to get its latest occurrences with stack and context. Each occurrence's requestId matches dstack.action_log.request_id, and traceId the trace.

- kind: read
- access: the errors.read permission
- errors: none of its own
- events: none

## health.get

Return API health.

- kind: read
- access: public
- errors: none of its own
- events: none

## invoices.approve

Approve an open invoice and start its payout.

- kind: write
- access: whoever the rules of invoices let approve the record in invoiceId
- errors: InvoiceInWrongStatus (409)
- events: invoices.approved

## invoices.cancel

Cancel an invoice that has not been paid. A payment already being taken is refunded.

- kind: write
- access: whoever the rules of invoices let cancel the record in invoiceId
- errors: InvoiceInWrongStatus (409)
- events: invoices.cancelled

## invoices.list

The invoices the caller may see: their own, and every one for people who approve or cancel them.

- kind: read
- access: anyone signed in, limited to the invoices they can see
- errors: none of its own
- events: none

## invoices.markPaid

Record that an approved invoice was paid.

- kind: write
- access: whoever the rules of invoices let mark as paid the record in invoiceId
- errors: InvoiceInWrongStatus (409)
- events: invoices.paid

## invoices.recordProblem

Record why an approved invoice was not paid. `failed` means no money moved. `unknown` means a person must check with the provider. An invoice cancelled in the meantime stays cancelled, and gets the note.

- kind: write
- access: whoever the rules of invoices let record a problem with the record in invoiceId
- errors: none of its own
- events: invoices.payment_problem

## roles.assign

Give a person a role. You can only give a role whose permissions you all hold.

- kind: write
- access: the roles.assign permission
- errors: none of its own
- events: none

## roles.list

Every role with its permissions and the ids of the people who hold it, and every permission the actions declare. A managed role follows the code and holds every permission.

- kind: read
- access: the roles.read permission
- errors: none of its own
- events: none

## roles.save

Create a role, or replace an existing role's permissions. You can only include permissions you hold. Managed roles follow the code and cannot be changed here.

- kind: write
- access: the roles.write permission
- errors: none of its own
- events: none

## roles.unassign

Take a role from a person. You can only take a role whose permissions you all hold, and not the managed admin role from its last holder.

- kind: write
- access: the roles.unassign permission
- errors: none of its own
- events: none
