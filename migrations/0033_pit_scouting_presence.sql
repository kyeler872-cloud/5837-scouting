CREATE TABLE IF NOT EXISTS event_pit_scouting_presence (
	league TEXT NOT NULL,
	season TEXT NOT NULL,
	event_code TEXT NOT NULL,
	team_number TEXT NOT NULL,
	user_id TEXT NOT NULL,
	account_name TEXT NOT NULL,
	expires_at TEXT NOT NULL,
	updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	PRIMARY KEY (league, season, event_code, team_number, user_id)
);

CREATE INDEX IF NOT EXISTS event_pit_scouting_presence_expiry_idx
	ON event_pit_scouting_presence (league, season, event_code, expires_at);
