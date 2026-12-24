CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  -- In links, such as #/@handle/components/clock, so it never changes.
  handle TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (provider, provider_id)
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

-- A sign-in under way. `key` is the state sent to the provider and then, once that has said who it
-- is, the code that the app trades for a session.
CREATE TABLE logins (
  key TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  return_to TEXT NOT NULL,
  provider TEXT NOT NULL,
  user_id INTEGER REFERENCES users (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

-- What people made. All of it is public.
CREATE TABLE schematics (
  owner_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  text TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, path)
);
CREATE INDEX schematics_recent ON schematics (updated_at DESC, owner_id, path);

-- Copies of what others made, under "@handle/path", which stay as they were when added.
CREATE TABLE added (
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (user_id, path)
);
