CREATE TABLE IF NOT EXISTS event_match_2026_open_scouting (
	league TEXT NOT NULL CHECK (league = 'FTC'),
	season TEXT NOT NULL CHECK (season = '2026'),
	event_code TEXT NOT NULL,
	match_key TEXT NOT NULL,
	team_number TEXT NOT NULL,
	flower INTEGER CHECK (flower IS NULL OR (flower >= 0 AND flower <= 10000)),
	pollen INTEGER CHECK (pollen IS NULL OR (pollen >= 0 AND pollen <= 10000)),
	nectar INTEGER CHECK (nectar IS NULL OR (nectar >= 0 AND nectar <= 10000)),
	alliance_tips INTEGER CHECK (alliance_tips IS NULL OR (alliance_tips >= 0 AND alliance_tips <= 10000)),
	alliance_auto_points INTEGER CHECK (alliance_auto_points IS NULL OR (alliance_auto_points >= 0 AND alliance_auto_points <= 10000)),
	additional_notes TEXT NOT NULL DEFAULT '',
	auto_pollen INTEGER NOT NULL CHECK (auto_pollen >= 0 AND auto_pollen <= 10000),
	auto_nectar INTEGER NOT NULL CHECK (auto_nectar >= 0 AND auto_nectar <= 10000),
	teleop_pollen INTEGER NOT NULL CHECK (teleop_pollen >= 0 AND teleop_pollen <= 10000),
	teleop_nectar INTEGER NOT NULL CHECK (teleop_nectar >= 0 AND teleop_nectar <= 10000),
	auto_left INTEGER NOT NULL CHECK (auto_left IN (0, 1)),
	auto_parked INTEGER NOT NULL CHECK (auto_parked IN (0, 1)),
	endgame_parked INTEGER NOT NULL CHECK (endgame_parked IN (0, 1)),
	updated_by TEXT NOT NULL,
	updated_by_account_name TEXT NOT NULL,
	updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	PRIMARY KEY (league, season, event_code, match_key, team_number)
);

CREATE INDEX IF NOT EXISTS event_match_2026_open_scouting_event_idx
	ON event_match_2026_open_scouting (league, season, event_code, match_key);
