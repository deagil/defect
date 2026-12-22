# Who can see and change what

Generated from `access/`. Do not edit by hand. Someone matched by several rules gets all of what they give.

## invoices

|  | owner | approver | canceller | payout | problems |
| --- | --- | --- | --- | --- | --- |
| Whoever | is its ownerId | has the invoices.approve permission | has the invoices.cancel permission | has the invoices.mark-paid permission | has the invoices.record-problem permission |
| Which records | every one | every one | every one | every one | every one |
| Can also | - | approve | cancel | mark as paid | record a problem with |
| `id` | see | see | see | see | see |
| `status` | see | see | see | see | see |
| `amountCents` | see | see | see | see | see |
| `approvedBy` | see | see | see | see | see |
| `chargeId` | - | see | see | see | see |
| `paymentNote` | - | see | see | see | see |
| `ownerId` | see | see | see | see | see |
