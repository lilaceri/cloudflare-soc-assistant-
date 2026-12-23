ALTER TABLE incidents ADD COLUMN cited TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(cited)); -- evidence IDs behind the explanation
