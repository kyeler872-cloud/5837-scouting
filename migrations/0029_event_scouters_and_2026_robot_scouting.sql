ALTER TABLE robot_entries ADD COLUMN updated_at TEXT;
ALTER TABLE robot_entries ADD COLUMN updated_by_account_name TEXT;

CREATE TABLE IF NOT EXISTS active_events (
	organization_id TEXT PRIMARY KEY NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
	league TEXT NOT NULL CHECK (league IN ('FTC', 'FRC')),
	season TEXT NOT NULL,
	event_code TEXT NOT NULL,
	event_name TEXT NOT NULL,
	updated_by TEXT NOT NULL,
	updated_by_account_name TEXT NOT NULL,
	updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE event_match_2026_scouting
	ADD COLUMN auto_pollen INTEGER CHECK (auto_pollen IS NULL OR (auto_pollen >= 0 AND auto_pollen <= 10000));
ALTER TABLE event_match_2026_scouting
	ADD COLUMN auto_nectar INTEGER CHECK (auto_nectar IS NULL OR (auto_nectar >= 0 AND auto_nectar <= 10000));
ALTER TABLE event_match_2026_scouting
	ADD COLUMN teleop_pollen INTEGER CHECK (teleop_pollen IS NULL OR (teleop_pollen >= 0 AND teleop_pollen <= 10000));
ALTER TABLE event_match_2026_scouting
	ADD COLUMN teleop_nectar INTEGER CHECK (teleop_nectar IS NULL OR (teleop_nectar >= 0 AND teleop_nectar <= 10000));
ALTER TABLE event_match_2026_scouting
	ADD COLUMN auto_left INTEGER CHECK (auto_left IS NULL OR auto_left IN (0, 1));
ALTER TABLE event_match_2026_scouting
	ADD COLUMN auto_parked INTEGER CHECK (auto_parked IS NULL OR auto_parked IN (0, 1));
ALTER TABLE event_match_2026_scouting
	ADD COLUMN endgame_parked INTEGER CHECK (endgame_parked IS NULL OR endgame_parked IN (0, 1));
