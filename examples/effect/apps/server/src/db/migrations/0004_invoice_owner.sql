ALTER TABLE invoices ADD COLUMN owner_id text REFERENCES auth."user" (id) ON DELETE SET NULL;
CREATE INDEX invoices_owner_id_idx ON invoices (owner_id);
