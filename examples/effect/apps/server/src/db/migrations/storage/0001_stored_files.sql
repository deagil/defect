CREATE TABLE stored_files (
  id text PRIMARY KEY,
  name text NOT NULL,
  content_type text NOT NULL,
  size_bytes bigint NOT NULL,
  uploaded_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  uploaded_at timestamptz,
  deleted_at timestamptz
);
CREATE INDEX stored_files_created_at_idx ON stored_files (created_at);
