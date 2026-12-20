CREATE TABLE invoices (
  id text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('open', 'approved', 'paid')),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  approved_by text,
  charge_id text
);
