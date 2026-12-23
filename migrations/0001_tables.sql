-- The system of record. Times are milliseconds since 1970 (UTC). JSON is stored as text.

CREATE TABLE model_versions (
  version TEXT PRIMARY KEY,
  threshold REAL NOT NULL,
  evaluation TEXT NOT NULL CHECK (json_valid(evaluation)),
  created_at INTEGER NOT NULL
);

CREATE TABLE incidents (
  id TEXT PRIMARY KEY,
  client_ip TEXT NOT NULL,
  attack_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'escalated', 'closed')),
  verdict TEXT CHECK (verdict IN ('true_positive', 'false_positive', 'benign', 'inconclusive')),
  assignee TEXT,
  score REAL NOT NULL,
  threshold REAL NOT NULL,
  model_version TEXT NOT NULL REFERENCES model_versions (version),
  reasons TEXT NOT NULL CHECK (json_valid(reasons)), -- top features against normal
  explanation TEXT, -- written by the LLM when first opened
  revision INTEGER NOT NULL DEFAULT 1, -- goes up with every change, to refuse edits of an outdated view
  demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1)), -- 1 for seeded history
  detected_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE evidence (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES incidents (id),
  kind TEXT NOT NULL,
  content TEXT NOT NULL CHECK (json_valid(content)),
  created_at INTEGER NOT NULL
);

CREATE TABLE decisions (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES incidents (id),
  action TEXT NOT NULL CHECK (action IN ('verdict', 'severity', 'assign', 'note', 'escalate', 'close', 'reopen')),
  old_value TEXT,
  new_value TEXT,
  reason TEXT NOT NULL CHECK (trim(reason) <> ''),
  analyst TEXT NOT NULL,
  llm_drafted INTEGER NOT NULL DEFAULT 0 CHECK (llm_drafted IN (0, 1)),
  created_at INTEGER NOT NULL
);

CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER
);

CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats (id),
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- One history per incident, or per chat when no incident is involved
CREATE TABLE audit (
  subject TEXT NOT NULL, -- the incident or chat ID
  position INTEGER NOT NULL CHECK (position > 0),
  event TEXT NOT NULL,
  actor TEXT NOT NULL,
  detail TEXT NOT NULL CHECK (json_valid(detail)),
  created_at INTEGER NOT NULL,
  previous_hash TEXT NOT NULL,
  hash TEXT NOT NULL,
  PRIMARY KEY (subject, position)
) WITHOUT ROWID;
