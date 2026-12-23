ALTER TABLE incidents ADD COLUMN run TEXT NOT NULL DEFAULT ''; -- the simulation run that the traffic came from
ALTER TABLE incidents ADD COLUMN suggested_type TEXT; -- the LLM's suggestion, never used for severity
