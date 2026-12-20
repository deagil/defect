import { DBOS } from "@dbos-inc/dbos-sdk";
import { actions } from "../actions/index.js";
import { runAction } from "../core/runner.js";
import type { Database } from "../db/client.js";

let workflowDb: Database | undefined;

export function bindWorkflowDb(db: Database): void {
  workflowDb = db;
}

async function approveInvoiceStep(invoiceId: string, actorId: string, idempotencyKey: string) {
  if (!workflowDb) throw new Error("workflow database is not bound");
  return runAction(workflowDb, actions, "invoices.approve", { invoiceId }, {
    actorId,
    requestId: idempotencyKey,
    idempotencyKey,
  });
}

async function approveInvoiceWorkflow(invoiceId: string, actorId: string, idempotencyKey: string) {
  const patched = await DBOS.patch("approve-invoice-v1");
  if (patched) {
    return DBOS.runStep(() => approveInvoiceStep(invoiceId, actorId, idempotencyKey), {
      name: "approve-invoice",
    });
  }
  return DBOS.runStep(() => approveInvoiceStep(invoiceId, actorId, idempotencyKey), {
    name: "approve-invoice",
  });
}

export const approveInvoiceWorkflowRegistered = DBOS.registerWorkflow(approveInvoiceWorkflow);
