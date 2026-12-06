ALTER TABLE event_match_2026_open_scouting
	ADD COLUMN auto_alliance_tips INTEGER CHECK (auto_alliance_tips IS NULL OR (auto_alliance_tips >= 0 AND auto_alliance_tips <= 10000));

ALTER TABLE event_match_2026_open_scouting
	ADD COLUMN teleop_alliance_tips INTEGER CHECK (teleop_alliance_tips IS NULL OR (teleop_alliance_tips >= 0 AND teleop_alliance_tips <= 10000));
