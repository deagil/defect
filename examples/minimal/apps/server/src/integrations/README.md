# Integrations

One file per vendor. It exports a small port, calls the vendor through `callPort`, and is the only place
that may import the vendor's SDK or use `fetch`. Workflow steps call integrations. Actions do not, because a
write action holds a database transaction open and cannot undo a remote call.
