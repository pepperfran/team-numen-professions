CREATE TABLE IF NOT EXISTS votes (
  profession TEXT NOT NULL,
  recipe_id TEXT NOT NULL,
  voter_hash TEXT NOT NULL CHECK(length(voter_hash) = 64),
  PRIMARY KEY (profession, recipe_id, voter_hash)
) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS votes_by_voter ON votes(voter_hash);
