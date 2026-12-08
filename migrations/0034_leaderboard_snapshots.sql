CREATE TABLE IF NOT EXISTS league_leaderboard_snapshots (
	league TEXT NOT NULL CHECK (league IN ('FTC', 'FRC')),
	season TEXT NOT NULL,
	event_code TEXT NOT NULL,
	rankings_json TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	PRIMARY KEY (league, season, event_code)
);
