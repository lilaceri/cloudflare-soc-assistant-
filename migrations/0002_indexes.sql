CREATE INDEX incidents_by_date ON incidents (detected_at);
CREATE INDEX incidents_by_client ON incidents (client_ip, detected_at);
CREATE INDEX incidents_by_status ON incidents (status, detected_at);
CREATE INDEX evidence_by_incident ON evidence (incident_id);
CREATE INDEX decisions_by_incident ON decisions (incident_id, created_at);
CREATE INDEX chats_by_owner ON chats (owner, updated_at);
CREATE INDEX messages_by_chat ON messages (chat_id);

-- Text search over chat messages. Messages are only ever added or deleted, so there is no update trigger.
CREATE VIRTUAL TABLE message_search USING fts5 (content, content = 'messages', content_rowid = 'id', tokenize = 'porter unicode61');

CREATE TRIGGER message_added AFTER INSERT ON messages BEGIN
  INSERT INTO message_search (rowid, content) VALUES (new.id, new.content);
END;

CREATE TRIGGER message_deleted AFTER DELETE ON messages BEGIN
  INSERT INTO message_search (message_search, rowid, content) VALUES ('delete', old.id, old.content);
END;
