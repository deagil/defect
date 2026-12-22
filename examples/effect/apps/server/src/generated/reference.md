# API reference

Generated from `actions/`. Do not edit by hand.

## errors.list

Unexpected errors, one group per fingerprint (error type and where it was thrown), most recent first. Pass a fingerprint to get its latest occurrences with stack and context. Each occurrence's requestId matches dstack.action_log.request_id, and traceId the trace.

- kind: read
- auth: session
- permission: errors.read
- errors: none of its own
- events: none

## health.get

Return API health.

- kind: read
- auth: public
- permission: none
- errors: none of its own
- events: none

## invoices.approve

Approve an open invoice and start its payout.

- kind: write
- auth: session
- permission: invoices.approve
- errors: InvoiceInWrongStatus (409)
- events: invoices.approved

## invoices.cancel

Cancel an invoice that has not been paid. A payment already being taken is refunded.

- kind: write
- auth: session
- permission: invoices.cancel
- errors: InvoiceInWrongStatus (409)
- events: invoices.cancelled

## invoices.markPaid

Record that an approved invoice was paid.

- kind: write
- auth: session
- permission: invoices.mark-paid
- errors: InvoiceInWrongStatus (409)
- events: invoices.paid

## invoices.recordProblem

Record why an approved invoice was not paid. `failed` means no money moved. `unknown` means a person must check with the provider. An invoice cancelled in the meantime stays cancelled, and gets the note.

- kind: write
- auth: session
- permission: invoices.record-problem
- errors: none of its own
- events: invoices.payment_problem

## roles.assign

Give a person a role. You can only give a role whose permissions you all hold.

- kind: write
- auth: session
- permission: roles.assign
- errors: none of its own
- events: none

## roles.list

Every role with its permissions and the ids of the people who hold it, and every permission the actions declare. A managed role follows the code and holds every permission.

- kind: read
- auth: session
- permission: roles.read
- errors: none of its own
- events: none

## roles.save

Create a role, or replace an existing role's permissions. You can only include permissions you hold. Managed roles follow the code and cannot be changed here.

- kind: write
- auth: session
- permission: roles.write
- errors: none of its own
- events: none

## roles.unassign

Take a role from a person. You can only take a role whose permissions you all hold, and not the managed admin role from its last holder.

- kind: write
- auth: session
- permission: roles.unassign
- errors: none of its own
- events: none
