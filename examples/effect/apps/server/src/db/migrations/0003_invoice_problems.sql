ALTER TABLE invoices DROP CONSTRAINT invoices_status_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_status_check
  CHECK (status IN ('open', 'approved', 'paid', 'cancelled', 'payment_failed', 'payment_unknown'));
ALTER TABLE invoices ADD COLUMN payment_note text;
