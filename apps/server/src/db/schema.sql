-- Krikbuzz Live PostgreSQL Schema
-- Compatible with Supabase Postgres (session pooler) and PGlite

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  teams JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'innings_break', 'completed', 'scheduled')),
  last_seq BIGINT NOT NULL DEFAULT 0,
  game_no INTEGER NOT NULL DEFAULT 1,
  state JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS balls (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL,
  game_no INTEGER NOT NULL,
  innings SMALLINT NOT NULL,
  over_no SMALLINT NOT NULL,
  ball_no SMALLINT NOT NULL,
  legal BOOLEAN NOT NULL,
  striker TEXT NOT NULL,
  non_striker TEXT NOT NULL,
  bowler TEXT NOT NULL,
  runs_bat SMALLINT NOT NULL DEFAULT 0,
  extra_type TEXT,
  extra_runs SMALLINT NOT NULL DEFAULT 0,
  wicket JSONB,
  score JSONB NOT NULL,
  free_hit BOOLEAN NOT NULL DEFAULT FALSE,
  ts BIGINT NOT NULL,
  PRIMARY KEY (match_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_balls_match_game ON balls (match_id, game_no, seq);
CREATE INDEX IF NOT EXISTS idx_balls_match_over ON balls (match_id, game_no, innings, over_no);

CREATE TABLE IF NOT EXISTS overs (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  game_no INTEGER NOT NULL,
  innings SMALLINT NOT NULL,
  over_no SMALLINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'locked', 'scored', 'void')),
  runs INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (match_id, game_no, innings, over_no)
);

CREATE TABLE IF NOT EXISTS predictions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  game_no INTEGER NOT NULL,
  innings SMALLINT NOT NULL,
  over_no SMALLINT NOT NULL,
  bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, match_id, game_no, innings, over_no)
);

CREATE INDEX IF NOT EXISTS idx_predictions_lookup ON predictions (match_id, game_no, innings, over_no);

CREATE TABLE IF NOT EXISTS leaderboard (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  points INTEGER NOT NULL DEFAULT 0,
  exact INTEGER NOT NULL DEFAULT 0,
  played INTEGER NOT NULL DEFAULT 0,
  reached_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (match_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_rank ON leaderboard (match_id, points DESC, exact DESC, reached_at ASC);

CREATE TABLE IF NOT EXISTS chat (
  id TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan',
  text TEXT NOT NULL,
  ts BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_match_ts ON chat (match_id, ts DESC);

CREATE TABLE IF NOT EXISTS commentary (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seq BIGINT NOT NULL,
  text TEXT NOT NULL,
  source TEXT NOT NULL,
  ts BIGINT NOT NULL,
  PRIMARY KEY (match_id, seq)
);

CREATE TABLE IF NOT EXISTS commentary_cache (
  fact_hash TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'gemini',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS summaries (
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  game_no INTEGER NOT NULL,
  innings SMALLINT NOT NULL,
  text TEXT NOT NULL,
  highlights JSONB NOT NULL DEFAULT '[]'::jsonb,
  source TEXT NOT NULL DEFAULT 'template',
  ts BIGINT NOT NULL,
  PRIMARY KEY (match_id, game_no, innings)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  subscription JSONB NOT NULL,
  last_notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
