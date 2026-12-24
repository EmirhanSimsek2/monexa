-- Claude's access to the data (custom connector, `/mcp`).

-- What Claude may do; the owner changes it in the app, and it applies to the next request.
CREATE TABLE connector_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  level TEXT NOT NULL DEFAULT 'full' CHECK (level IN ('off', 'read', 'write', 'full'))
) STRICT;
INSERT INTO connector_settings (id) VALUES (1);

-- One-time codes between the consent page and the token request.
CREATE TABLE connector_codes (
  code_hash TEXT PRIMARY KEY NOT NULL,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

-- One row per connection. A refresh replaces both tokens of the row.
CREATE TABLE connector_grants (
  id INTEGER PRIMARY KEY,
  access_hash TEXT NOT NULL UNIQUE,
  access_expires_at INTEGER NOT NULL,
  refresh_hash TEXT NOT NULL UNIQUE,
  refresh_expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL
) STRICT;
