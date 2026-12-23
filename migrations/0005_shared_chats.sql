ALTER TABLE chats ADD COLUMN owner_key TEXT NOT NULL DEFAULT ''; -- a hash of the browser's ID; only its holder may archive the chat

-- The incidents that each chat covered
CREATE TABLE chat_incidents (
  chat_id TEXT NOT NULL REFERENCES chats (id),
  incident_id TEXT NOT NULL REFERENCES incidents (id),
  PRIMARY KEY (chat_id, incident_id)
) WITHOUT ROWID;
CREATE INDEX chats_by_incident ON chat_incidents (incident_id);
