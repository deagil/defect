# API reference

Generated from `actions/`. Do not edit by hand.

## errors.list

Unexpected errors, one group per fingerprint (error type and where it was thrown), most recent first. Pass a fingerprint to get that group and its occurrences with stack and context, newest first. Each occurrence's requestId matches dstack.action_log.request_id, and traceId the trace. A group whose error happens again moves to the first page.

- route: GET /api/v1/errors
- kind: read
- access: the errors.read permission
- mcp: a tool that only reads
- errors: none of its own
- events: none

## health.get

Return API health.

- route: GET /api/v1/health
- kind: read
- access: public
- mcp: a tool that only reads
- errors: none of its own
- events: none

## invoices.approve

Approve an open invoice and start its payout.

- route: POST /api/v1/invoices/:invoiceId/approve
- kind: write
- access: whoever the rules of invoices let approve the record in invoiceId
- mcp: a tool that writes
- errors: InvoiceInWrongStatus (409)
- events: invoices.approved

## invoices.cancel

Cancel an invoice that has not been paid. A payment already being taken is refunded.

- route: POST /api/v1/invoices/:invoiceId/cancel
- kind: write
- access: whoever the rules of invoices let cancel the record in invoiceId
- mcp: a destructive tool
- errors: InvoiceInWrongStatus (409)
- events: invoices.cancelled

## invoices.list

The invoices the caller may see: their own, and every one for people who approve or cancel them. Only the latter get the payment note.

- route: GET /api/v1/invoices
- kind: read
- access: anyone signed in, limited to the invoices they can see
- mcp: a tool that only reads
- errors: none of its own
- events: none

## invoices.markPaid

Record that an approved invoice was paid.

- route: POST /api/v1/invoices/:invoiceId/payment
- kind: write
- access: whoever the rules of invoices let mark as paid the record in invoiceId
- mcp: a tool that writes
- errors: InvoiceInWrongStatus (409)
- events: invoices.paid

## invoices.recordProblem

Record why an approved invoice was not paid. `failed` means no money moved. `unknown` means a person must check with the provider. An invoice cancelled in the meantime stays cancelled, and gets the note.

- route: POST /api/v1/invoices/:invoiceId/problem
- kind: write
- access: whoever the rules of invoices let record a problem with the record in invoiceId
- mcp: a tool that writes
- errors: none of its own
- events: invoices.payment_problem

## roles.assign

Give a person a role. You can only give a role whose permissions you all hold.

- route: POST /api/v1/users/:userId/roles
- kind: write
- access: the roles.assign permission
- mcp: not a tool
- errors: none of its own
- events: none

## roles.list

Every role with its permissions and the ids of the people who hold it, and every permission the actions declare. A managed role follows the code and holds every permission.

- route: GET /api/v1/roles
- kind: read
- access: the roles.read permission
- mcp: a tool that only reads
- errors: none of its own
- events: none

## roles.save

Create a role, or replace an existing role's permissions. You can only include permissions you hold. Managed roles follow the code and cannot be changed here.

- route: PUT /api/v1/roles/:name
- kind: write
- access: the roles.write permission
- mcp: not a tool
- errors: none of its own
- events: none

## roles.unassign

Take a role from a person. You can only take a role whose permissions you all hold, and not the managed admin role from its last holder.

- route: DELETE /api/v1/users/:userId/roles/:role
- kind: write
- access: the roles.unassign permission
- mcp: not a tool
- errors: none of its own
- events: none
