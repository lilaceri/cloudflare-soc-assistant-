-- Made-up records for local development: npx wrangler d1 execute soc-assistant --local --file src/testing/test-data.sql
-- Safe to load twice. Statements end with a semicolon at the end of a line.

INSERT OR IGNORE INTO model_versions (version, threshold, evaluation, created_at) VALUES
  ('test-model', -0.19, '{}', 1798020000000);

INSERT OR IGNORE INTO incidents
  (id, client_ip, attack_type, severity, status, verdict, assignee, score, threshold, model_version, reasons, detected_at, updated_at) VALUES
  ('test-1', '198.18.0.7', 'credential_stuffing', 'high', 'new', NULL, NULL, 6.1, -0.19, 'test-model', '[]', 1798020600000, 1798020600000),
  ('test-2', '198.18.0.9', 'path_scanning', 'low', 'in_progress', NULL, 'analyst@soc.example', 0.8, -0.19, 'test-model', '[]', 1798021200000, 1798021200000),
  ('test-3', '198.18.1.4', 'sql_injection', 'critical', 'escalated', 'true_positive', 'analyst@soc.example', 9.4, -0.19, 'test-model', '[]', 1798021800000, 1798021800000),
  ('test-4', '198.18.2.2', 'forgotten_password', 'low', 'closed', 'false_positive', 'analyst@soc.example', 0.3, -0.19, 'test-model', '[]', 1798022400000, 1798022400000),
  ('test-5', '198.18.2.8', 'authorised_scan', 'medium', 'closed', 'benign', 'analyst@soc.example', 3.2, -0.19, 'test-model', '[]', 1798023000000, 1798023000000),
  ('test-6', '198.18.3.5', 'scraping', 'medium', 'closed', 'inconclusive', 'analyst@soc.example', 1.9, -0.19, 'test-model', '[]', 1798023600000, 1798023600000);

INSERT OR IGNORE INTO evidence (id, incident_id, kind, content, created_at) VALUES
  ('test-ev-3', 'test-3', 'traffic', '[{"method":"GET","path":"/search","query":"q=%27+OR+1%3D1","status":200}]', 1798021800000);

INSERT OR IGNORE INTO decisions (id, incident_id, action, old_value, new_value, reason, analyst, created_at) VALUES
  ('test-d-1', 'test-3', 'verdict', NULL, 'true_positive', 'SQL injection string in the search box', 'analyst@soc.example', 1798021900000),
  ('test-d-2', 'test-3', 'escalate', 'in_progress', 'escalated', 'Needs the database team', 'analyst@soc.example', 1798021950000),
  ('test-d-3', 'test-4', 'close', 'in_progress', 'closed', 'The customer mistyped their password', 'analyst@soc.example', 1798022600000);

INSERT OR IGNORE INTO chats (id, owner, title, created_at, updated_at) VALUES
  ('test-chat-1', 'analyst@soc.example', 'SQL injection from 198.18.1.4', 1798021810000, 1798021820000);

INSERT OR IGNORE INTO messages (id, chat_id, role, content, created_at) VALUES
  (9000001, 'test-chat-1', 'user', 'Why was this flagged?', 1798021810000),
  (9000002, 'test-chat-1', 'assistant', 'A search contained text that looks like SQL injection.', 1798021820000);
