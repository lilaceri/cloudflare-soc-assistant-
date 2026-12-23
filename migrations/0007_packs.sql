-- Related incidents, prepared when an incident is opened. Outdated once the incident's revision has moved on.
CREATE TABLE packs (
  incident_id TEXT PRIMARY KEY REFERENCES incidents (id),
  revision INTEGER NOT NULL,
  related TEXT NOT NULL CHECK (json_valid(related))
) WITHOUT ROWID;
