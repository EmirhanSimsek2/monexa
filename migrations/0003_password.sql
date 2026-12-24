-- The owner's password. It replaces the Worker secret LOGIN_KEY_HASH, so that the app can change it.
-- `npm run password` sets it the first time, or when it is forgotten.
CREATE TABLE owner_password (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  iterations INTEGER NOT NULL
) STRICT;
