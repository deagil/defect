CREATE TABLE assistant_chats (
  person_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  id text NOT NULL,
  tab text NOT NULL,
  version integer NOT NULL DEFAULT 1,
  messages json NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (person_id, id)
);

CREATE TABLE assistant_runs (
  person_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  id text NOT NULL,
  chat_id text NOT NULL,
  record json NOT NULL,
  starts_at integer NOT NULL,
  beat_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  PRIMARY KEY (person_id, id),
  FOREIGN KEY (person_id, chat_id) REFERENCES assistant_chats ON DELETE CASCADE
);
CREATE INDEX assistant_runs_chat_idx ON assistant_runs (person_id, chat_id);

CREATE TABLE assistant_interrupts (
  person_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  id text NOT NULL,
  chat_id text NOT NULL,
  record json NOT NULL,
  PRIMARY KEY (person_id, id),
  FOREIGN KEY (person_id, chat_id) REFERENCES assistant_chats ON DELETE CASCADE
);
CREATE INDEX assistant_interrupts_chat_idx ON assistant_interrupts (person_id, chat_id);

CREATE TABLE assistant_log (
  person_id text NOT NULL REFERENCES auth."user"(id) ON DELETE CASCADE,
  run_id text NOT NULL,
  seq integer NOT NULL,
  chunk json NOT NULL,
  PRIMARY KEY (person_id, run_id, seq),
  FOREIGN KEY (person_id, run_id) REFERENCES assistant_runs ON DELETE CASCADE
);
