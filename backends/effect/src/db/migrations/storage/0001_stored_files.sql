CREATE TABLE stored_files (
  id text PRIMARY KEY,
  -- defect:multi-tenant
  org_id text NOT NULL REFERENCES auth.organisation(id) ON DELETE CASCADE,
  -- defect:end multi-tenant
  name text NOT NULL,
  content_type text NOT NULL,
  size_bytes bigint NOT NULL,
  uploaded_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  uploaded_at timestamptz,
  deleted_at timestamptz
);
-- defect:multi-tenant
CREATE INDEX stored_files_org_id_created_at_idx ON stored_files (org_id, created_at);
-- defect:end multi-tenant
-- defect:single-tenant
-- CREATE INDEX stored_files_created_at_idx ON stored_files (created_at);
-- defect:end single-tenant
