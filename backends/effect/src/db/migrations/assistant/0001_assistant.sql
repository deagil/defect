CREATE TABLE assistant_chats (
  -- defect:multi-tenant
  org_id text NOT NULL REFERENCES auth.organisation(id) ON DELETE CASCADE,
  -- defect:end multi-tenant
  person_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  id text NOT NULL,
  tab text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  messages json NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  -- defect:multi-tenant
  PRIMARY KEY (org_id, person_id, id)
  -- defect:end multi-tenant
  -- defect:single-tenant
  -- PRIMARY KEY (person_id, id)
  -- defect:end single-tenant
);

CREATE TABLE assistant_runs (
  -- defect:multi-tenant
  org_id text NOT NULL REFERENCES auth.organisation(id) ON DELETE CASCADE,
  -- defect:end multi-tenant
  person_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  id text NOT NULL,
  chat_id text NOT NULL,
  record json NOT NULL,
  starts_at integer NOT NULL,
  beat_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  -- defect:multi-tenant
  PRIMARY KEY (org_id, person_id, id),
  FOREIGN KEY (org_id, person_id, chat_id) REFERENCES assistant_chats ON DELETE CASCADE
  -- defect:end multi-tenant
  -- defect:single-tenant
  -- PRIMARY KEY (person_id, id),
  -- FOREIGN KEY (person_id, chat_id) REFERENCES assistant_chats ON DELETE CASCADE
  -- defect:end single-tenant
);
-- defect:multi-tenant
CREATE INDEX assistant_runs_chat_idx ON assistant_runs (org_id, person_id, chat_id);
-- defect:end multi-tenant
-- defect:single-tenant
-- CREATE INDEX assistant_runs_chat_idx ON assistant_runs (person_id, chat_id);
-- defect:end single-tenant

CREATE TABLE assistant_interrupts (
  -- defect:multi-tenant
  org_id text NOT NULL REFERENCES auth.organisation(id) ON DELETE CASCADE,
  -- defect:end multi-tenant
  person_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  id text NOT NULL,
  chat_id text NOT NULL,
  record json NOT NULL,
  -- defect:multi-tenant
  PRIMARY KEY (org_id, person_id, id),
  FOREIGN KEY (org_id, person_id, chat_id) REFERENCES assistant_chats ON DELETE CASCADE
  -- defect:end multi-tenant
  -- defect:single-tenant
  -- PRIMARY KEY (person_id, id),
  -- FOREIGN KEY (person_id, chat_id) REFERENCES assistant_chats ON DELETE CASCADE
  -- defect:end single-tenant
);
-- defect:multi-tenant
CREATE INDEX assistant_interrupts_chat_idx ON assistant_interrupts (org_id, person_id, chat_id);
-- defect:end multi-tenant
-- defect:single-tenant
-- CREATE INDEX assistant_interrupts_chat_idx ON assistant_interrupts (person_id, chat_id);
-- defect:end single-tenant

CREATE TABLE assistant_log (
  -- defect:multi-tenant
  org_id text NOT NULL REFERENCES auth.organisation(id) ON DELETE CASCADE,
  -- defect:end multi-tenant
  person_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  run_id text NOT NULL,
  seq integer NOT NULL,
  chunk json NOT NULL,
  -- defect:multi-tenant
  PRIMARY KEY (org_id, person_id, run_id, seq),
  FOREIGN KEY (org_id, person_id, run_id) REFERENCES assistant_runs ON DELETE CASCADE
  -- defect:end multi-tenant
  -- defect:single-tenant
  -- PRIMARY KEY (person_id, run_id, seq),
  -- FOREIGN KEY (person_id, run_id) REFERENCES assistant_runs ON DELETE CASCADE
  -- defect:end single-tenant
);
