CREATE TABLE IF NOT EXISTS event_match_2026_scouting_locks (
	league TEXT NOT NULL CHECK (league = 'FTC'),
	season TEXT NOT NULL CHECK (season = '2026'),
	event_code TEXT NOT NULL,
	match_key TEXT NOT NULL,
	red_user_id TEXT,
	red_account_name TEXT,
	red_mode TEXT CHECK (red_mode IS NULL OR red_mode IN ('red', 'both')),
	red_expires_at TEXT,
	blue_user_id TEXT,
	blue_account_name TEXT,
	blue_mode TEXT CHECK (blue_mode IS NULL OR blue_mode IN ('blue', 'both')),
	blue_expires_at TEXT,
	updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	PRIMARY KEY (league, season, event_code, match_key)
);
