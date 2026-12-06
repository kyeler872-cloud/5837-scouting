import { createClerkClient, verifyToken } from "@clerk/backend";
import type { Route } from "./+types/api.team";
import { cloudflareContext } from "../cloudflare-context";
import { getOrganizationMembership } from "../organizations.server";
import { auditStatement, getAuditActor, getLocalContributorName, resolveAccountName, CONTRIBUTOR_EMAIL } from "../audit.server";
import { parseNoteAttributions, type NoteAttribution } from "../note-attribution";

type FtcEnv = Env & {
	CLERK_SECRET_KEY?: string;
	FTC_API_KEY?: string;
	FTC_API_USERNAME?: string;
	FTC_API_AUTH?: string;
	TBA_AUTH_KEY?: string;
	SCOUTING_DB?: D1Database;
};

type FtcResponse<T> = {
	data: T | null;
	status: number;
	warning?: string;
};

const FTC_API_BASE = "https://ftc-api.firstinspires.org/v2.0";
const TBA_API_BASE = "https://www.thebluealliance.com/api/v3";
const DEFAULT_SEASON = "2026";
type League = "FTC" | "FRC";
type EventPerformance = {
	eventCode: string;
	eventName: string;
	eventDate: string | null;
	auto: string | null;
	teleop: string | null;
};
type SeasonRecord = {
	wins: number;
	losses: number;
	ties: number;
	matchCount: number;
	winPercentage: string | null;
	averagePointsFor: string | null;
	averagePointsAgainst: string | null;
};

function getLeague(url: URL): League | null {
	const league = url.searchParams.get("league")?.trim().toUpperCase() || "FTC";
	return league === "FTC" || league === "FRC" ? league : null;
}

type RobotEntry = {
	id: string;
	name: string;
	description: string;
	imageUrls: RobotImage[];
	startMonth: string;
	endMonth: string | null;
	scoringCapabilities: RobotScoringCapabilities;
	autos: RobotAuto[];
	updatedAt: string | null;
	updatedBy: string | null;
};

type AutoPoint = { x: number; y: number };
type RobotAuto = {
	id: string;
	name: string;
	alliance: "red" | "blue";
	score: number | null;
	path: { points: AutoPoint[]; controls: AutoPoint[] };
};

type RobotScoringCapabilities = {
	flower: boolean;
	flowerActions: ("Take from" | "Input into")[];
	hive: boolean;
	hivePosition: "Underhand" | "Overhand" | null;
	hiveShooterType: "Fixed" | "Dynamic" | null;
};

type RobotImage = {
	id: string;
	url: string;
	addedBy: string | null;
	displayName: string;
};

const EMPTY_SCORING_CAPABILITIES: RobotScoringCapabilities = {
	flower: false,
	flowerActions: [],
	hive: false,
	hivePosition: null,
	hiveShooterType: null,
};

function parseRobotScoringCapabilities(value: unknown): RobotScoringCapabilities | null {
	if (typeof value !== "object" || value === null) return null;
	const capabilities = value as Record<string, unknown>;
	if (typeof capabilities.flower !== "boolean" || typeof capabilities.hive !== "boolean") return null;
	const validActions = ["Take from", "Input into"] as const;
	if (!Array.isArray(capabilities.flowerActions) || !capabilities.flowerActions.every((action) => validActions.includes(action as typeof validActions[number]))) return null;
	const validPositions = ["Underhand", "Overhand"];
	if (capabilities.hivePosition !== null && !validPositions.includes(String(capabilities.hivePosition))) return null;
	const validShooterTypes = ["Fixed", "Dynamic"];
	if (capabilities.hiveShooterType !== null && !validShooterTypes.includes(String(capabilities.hiveShooterType))) return null;
	return {
		flower: capabilities.flower,
		flowerActions: capabilities.flower ? capabilities.flowerActions as RobotScoringCapabilities["flowerActions"] : [],
		hive: capabilities.hive,
		hivePosition: capabilities.hive ? capabilities.hivePosition as RobotScoringCapabilities["hivePosition"] : null,
		hiveShooterType: capabilities.hive && capabilities.hivePosition
			? capabilities.hiveShooterType as RobotScoringCapabilities["hiveShooterType"]
			: null,
	};
}

function parseRobotAutos(value: string): RobotAuto[] {
	const parsed: unknown = JSON.parse(value);
	if (!Array.isArray(parsed)) throw new Error("Robot autonomous data is invalid.");
	return parsed.map((item: unknown) => {
		if (typeof item !== "object" || item === null) throw new Error("Robot autonomous data is invalid.");
		const auto = item as Record<string, unknown>;
		if (
			typeof auto.id !== "string" ||
			typeof auto.name !== "string" ||
			(auto.alliance !== "red" && auto.alliance !== "blue") ||
			(auto.score !== null && (typeof auto.score !== "number" || !Number.isFinite(auto.score))) ||
			typeof auto.path !== "object" ||
			auto.path === null
		) throw new Error("Robot autonomous data is invalid.");
		const path = auto.path as Record<string, unknown>;
		if (!Array.isArray(path.points) || !Array.isArray(path.controls)) throw new Error("Robot autonomous path is invalid.");
		const validPoint = (point: unknown): point is AutoPoint =>
			typeof point === "object" &&
			point !== null &&
			"x" in point &&
			typeof point.x === "number" &&
			Number.isFinite(point.x) &&
			point.x >= 0 &&
			point.x <= 1000 &&
			"y" in point &&
			typeof point.y === "number" &&
			Number.isFinite(point.y) &&
			point.y >= 0 &&
			point.y <= 1000;
		if (!path.points.every(validPoint) || !path.controls.every(validPoint) || path.controls.length !== Math.max(0, path.points.length - 1)) {
			throw new Error("Robot autonomous path is invalid.");
		}
		return {
			id: auto.id,
			name: auto.name,
			alliance: auto.alliance,
			score: auto.score,
			path: { points: path.points, controls: path.controls },
		};
	});
}

function validateRobotAuto(value: unknown): Omit<RobotAuto, "name"> & { name: string } | null {
	if (typeof value !== "object" || value === null) return null;
	const auto = value as Record<string, unknown>;
	if (
		typeof auto.id !== "string" ||
		!auto.id ||
		auto.id.length > 100 ||
		typeof auto.name !== "string" ||
		auto.name.trim().length > 120 ||
		(auto.alliance !== "red" && auto.alliance !== "blue") ||
		(auto.score !== null && (typeof auto.score !== "number" || !Number.isFinite(auto.score) || auto.score < 0 || auto.score > 1000)) ||
		typeof auto.path !== "object" ||
		auto.path === null
	) return null;
	const path = auto.path as Record<string, unknown>;
	if (!Array.isArray(path.points) || path.points.length < 2 || path.points.length > 50 || !Array.isArray(path.controls)) return null;
	const isPoint = (point: unknown): point is AutoPoint =>
		typeof point === "object" &&
		point !== null &&
		"x" in point &&
		typeof point.x === "number" &&
		Number.isFinite(point.x) &&
		point.x >= 0 &&
		point.x <= 1000 &&
		"y" in point &&
		typeof point.y === "number" &&
		Number.isFinite(point.y) &&
		point.y >= 0 &&
		point.y <= 1000;
	if (!path.points.every(isPoint) || !path.controls.every(isPoint) || path.controls.length !== path.points.length - 1) return null;
	return {
		id: auto.id,
		name: auto.name.trim(),
		alliance: auto.alliance,
		score: auto.score,
		path: { points: path.points, controls: path.controls },
	};
}

const SOCIAL_PLATFORMS = ["website", "facebook", "x", "instagram", "youtube", "email", "other"] as const;
type SocialPlatform = typeof SOCIAL_PLATFORMS[number];
type SocialLinks = Record<SocialPlatform, string>;

function parseRobotImages(value: string): RobotImage[] {
	const parsed: unknown = JSON.parse(value);
	if (!Array.isArray(parsed)) throw new Error("Robot image data is invalid.");
	return parsed.map((image: unknown, index): RobotImage => {
		if (typeof image === "string") {
			return { id: `legacy-${index}`, url: image, addedBy: null, displayName: "Contributor unavailable" };
		}
		if (typeof image === "object" && image !== null && "url" in image && typeof image.url === "string") {
			const id = "id" in image && typeof image.id === "string" ? image.id : `legacy-${index}`;
			const addedBy = "addedBy" in image && typeof image.addedBy === "string" ? image.addedBy : null;
			const displayName = "displayName" in image && typeof image.displayName === "string"
				? image.displayName
				: "Contributor unavailable";
			return { id, url: image.url, addedBy, displayName };
		}
		throw new Error("Robot image data is invalid.");
	});
}

function listFrom<T>(value: Record<string, unknown> | null, key: string): T[] {
	if (!value) return [];
	const list = value[key];
	return Array.isArray(list) ? (list as T[]) : [];
}

function textValue(record: Record<string, unknown>, keys: string[]) {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.trim()) return value.trim();
		if (typeof value === "number") return String(value);
	}
	return "";
}

function mentionsTeamNumber(note: string, teamNumber: string) {
	const escaped = teamNumber.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`(^|\\D)${escaped}(?=\\D|$)`).test(note);
}

function json(data: unknown, status = 200) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "private, max-age=300",
		},
	});
}

function getFtcAuthorization(env: FtcEnv) {
	if (env.FTC_API_AUTH) {
		return env.FTC_API_AUTH.startsWith("Basic ")
			? env.FTC_API_AUTH
			: `Basic ${env.FTC_API_AUTH}`;
	}

	if (env.FTC_API_USERNAME && env.FTC_API_KEY) {
		return `Basic ${btoa(`${env.FTC_API_USERNAME}:${env.FTC_API_KEY}`)}`;
	}

	return null;
}

async function authenticate(request: Request, env: FtcEnv) {
	if (!env.CLERK_SECRET_KEY) return null;
	const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
	if (!token) return null;
	try {
		return await verifyToken(token, { secretKey: env.CLERK_SECRET_KEY });
	} catch {
		return null;
	}
}

async function getOverrides(db: D1Database | undefined, organizationId: string, teamNumber: string, season: string) {
	if (!db || typeof db.prepare !== "function") return {};
	try {
		const result = await db
			.prepare("SELECT field, value, updated_by, updated_by_first_name, updated_by_last_initial, updated_by_account_name FROM team_overrides WHERE organization_id = ? AND team_number = ? AND season = ?")
			.bind(organizationId, teamNumber, season)
			.all<{ field: string; value: string; updated_by: string; updated_by_first_name: string | null; updated_by_last_initial: string | null; updated_by_account_name: string | null }>();
		return Object.fromEntries(result.results.map((row) => [row.field, {
			value: row.value,
			displayName: row.updated_by_account_name || formatDisplayName(row.updated_by_first_name, row.updated_by_last_initial),
		}]));
	} catch (error) {
		console.error(JSON.stringify({ message: "Could not read team overrides", error: error instanceof Error ? error.message : String(error) }));
		return {};
	}
}

async function getSelectedEvents(db: D1Database | undefined, teamNumber: string, season: string) {
	if (!db || typeof db.prepare !== "function") return {};
	try {
		const result = await db.prepare("SELECT event_code, event_name, added_by, added_by_first_name, added_by_last_initial, added_by_account_name FROM selected_events WHERE team_number = ? AND season = ?")
			.bind(teamNumber, season).all<{ event_code: string; event_name: string; added_by: string; added_by_first_name: string | null; added_by_last_initial: string | null; added_by_account_name: string | null }>();
		return Object.fromEntries(result.results.map((row) => [row.event_code, {
			eventName: row.event_name,
			displayName: row.added_by_account_name || formatDisplayName(row.added_by_first_name, row.added_by_last_initial),
		}]));
	} catch (error) {
		console.error(JSON.stringify({ message: "Could not read selected events", error: error instanceof Error ? error.message : String(error) }));
		return {};
	}
}

async function getCustomEvents(db: D1Database | undefined, teamNumber: string, season: string) {
	if (!db || typeof db.prepare !== "function") return [];
	try {
		const result = await db.prepare("SELECT event_code, event_name, event_date, created_by, created_by_first_name, created_by_last_initial, created_by_account_name FROM custom_events WHERE team_number = ? AND season = ? ORDER BY event_date IS NULL, event_date, created_at")
			.bind(teamNumber, season).all<{ event_code: string; event_name: string; event_date: string | null; created_by: string; created_by_first_name: string | null; created_by_last_initial: string | null; created_by_account_name: string | null }>();
		return result.results.map((row) => ({
			code: row.event_code,
			name: row.event_name,
			date: row.event_date,
			displayName: row.created_by_account_name || formatDisplayName(row.created_by_first_name, row.created_by_last_initial),
		}));
	} catch (error) {
		console.error(JSON.stringify({ message: "Could not read custom events", error: error instanceof Error ? error.message : String(error) }));
		return [];
	}
}

async function getRobots(db: D1Database | undefined, teamNumber: string, season: string): Promise<RobotEntry[]> {
	if (!db || typeof db.prepare !== "function") return [];
	try {
		const result = await db.prepare(`SELECT id, name, description, image_urls, start_month, end_month, scoring_capabilities, autos,
			updated_at, updated_by_account_name
			FROM robot_entries WHERE team_number = ? AND season = ?
			ORDER BY (end_month IS NULL) DESC, start_month DESC, created_at DESC`)
			.bind(teamNumber, season)
			.all<{
				id: string; name: string; description: string; image_urls: string; start_month: string;
				end_month: string | null; scoring_capabilities: string; autos: string;
				updated_at: string | null; updated_by_account_name: string | null;
			}>();
		return result.results.map((row) => ({
			id: row.id,
			name: row.name,
			description: row.description,
			imageUrls: parseRobotImages(row.image_urls),
			startMonth: row.start_month,
			endMonth: row.end_month,
			scoringCapabilities: parseRobotScoringCapabilities(JSON.parse(row.scoring_capabilities)) || EMPTY_SCORING_CAPABILITIES,
			autos: parseRobotAutos(row.autos),
			updatedAt: row.updated_at,
			updatedBy: row.updated_by_account_name,
		}));
	} catch (error) {
		console.error(JSON.stringify({ message: "Could not read robot entries", error: error instanceof Error ? error.message : String(error) }));
		return [];
	}
}

async function getSocialLinks(db: D1Database | undefined, league: League, teamNumber: string): Promise<SocialLinks> {
	const links = Object.fromEntries(SOCIAL_PLATFORMS.map((platform) => [platform, ""])) as SocialLinks;
	if (!db || typeof db.prepare !== "function") return links;
	try {
		const result = await db.prepare("SELECT platform, value FROM team_social_links WHERE league = ? AND team_number = ?")
			.bind(league, teamNumber)
			.all<{ platform: string; value: string }>();
		for (const row of result.results) {
			if (SOCIAL_PLATFORMS.includes(row.platform as SocialPlatform)) links[row.platform as SocialPlatform] = row.value;
		}
		return links;
	} catch (error) {
		console.error(JSON.stringify({ message: "Could not read team social links", error: error instanceof Error ? error.message : String(error) }));
		return links;
	}
}

function formatDisplayName(firstName: string | null, lastInitial: string | null) {
	if (firstName) return `${firstName}${lastInitial ? ` ${lastInitial}.` : ""}`;
	return "Account name unavailable";
}

async function getUserIdentity(env: FtcEnv, userId: string, contributorName: string | null) {
	const user = await createClerkClient({ secretKey: env.CLERK_SECRET_KEY }).users.getUser(userId);
	const email = user.primaryEmailAddress?.emailAddress?.trim().toLowerCase() || null;
	const membership = env.SCOUTING_DB
		? await env.SCOUTING_DB.prepare("SELECT role FROM organization_memberships WHERE user_id = ?")
			.bind(userId).first<{ role: string }>()
		: null;
	const isContributor = email === CONTRIBUTOR_EMAIL || membership?.role === "kiosk";
	const creditedName = resolveAccountName(email, user.fullName?.trim() || user.username?.trim() || "Unknown account", contributorName, true, membership?.role === "kiosk");
	const firstName = isContributor ? creditedName : user.firstName?.trim();
	const lastName = isContributor ? "" : user.lastName?.trim();
	if (!firstName || (!lastName && !isContributor)) throw new Error("Clerk first and last names are required.");
	const lastInitial = isContributor ? null : lastName?.charAt(0) || null;
	const accountName = creditedName;
	return {
		firstName: firstName.slice(0, 100),
		lastInitial,
		accountName: accountName.slice(0, 100),
		email,
	};
}

const EDITABLE_FIELDS = new Set(["autoNotes", "teleopNotes"]);

function averageAllianceScore(matches: Record<string, unknown>[], teamNumber: string, phase: "Auto" | "Teleop") {
	const scores: number[] = [];
	for (const match of matches) {
		const teams = Array.isArray(match.teams) ? match.teams as Record<string, unknown>[] : [];
		const assignment = teams.find((team) => String(team.teamNumber) === teamNumber);
		const station = typeof assignment?.station === "string" ? assignment.station.toLowerCase() : "";
		const alliance = station.startsWith("red") ? "Red" : station.startsWith("blue") ? "Blue" : null;
		if (!alliance) continue;
		const readScore = (name: string) => {
			const value = match[`score${alliance}${name}`];
			return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
		};
		const autoScore = readScore("Auto");
		let score: number | null = autoScore;
		if (phase === "Teleop") {
			const driveControlledScore = readScore("DriveControlled") ?? readScore("Teleop");
			const endgameScore = readScore("Endgame");
			const finalScore = readScore("Final");
			const foulScore = readScore("Foul") ?? 0;
			score = driveControlledScore !== null && endgameScore !== null
				? driveControlledScore + endgameScore
				: finalScore !== null && autoScore !== null
					? finalScore - autoScore - foulScore
					: null;
		}
		if (score !== null && Number.isFinite(score) && score >= 0) scores.push(score);
	}
	return {
		average: scores.length ? (scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(1) : null,
		matchCount: scores.length,
	};
}

function averageFrcScore(matches: Record<string, unknown>[], teamKey: string, phase: "autoPoints" | "teleopPoints") {
	const scores: number[] = [];
	for (const match of matches) {
		const alliances = typeof match.alliances === "object" && match.alliances !== null
			? match.alliances as Record<string, unknown>
			: {};
		const breakdown = typeof match.score_breakdown === "object" && match.score_breakdown !== null
			? match.score_breakdown as Record<string, unknown>
			: {};
		for (const color of ["red", "blue"]) {
			const alliance = typeof alliances[color] === "object" && alliances[color] !== null
				? alliances[color] as Record<string, unknown>
				: {};
			const teams = Array.isArray(alliance.team_keys) ? alliance.team_keys : [];
			if (!teams.includes(teamKey)) continue;
			const allianceScore = typeof breakdown[color] === "object" && breakdown[color] !== null
				? breakdown[color] as Record<string, unknown>
				: {};
			const score = allianceScore[phase] ?? allianceScore[phase === "autoPoints" ? "auto_points" : "teleop_points"];
			if (typeof score === "number" && Number.isFinite(score) && score >= 0) scores.push(score);
		}
	}
	return {
		average: scores.length ? (scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(1) : null,
		matchCount: scores.length,
	};
}

function seasonRecord(league: League, matches: Record<string, unknown>[], teamNumber: string): SeasonRecord {
	let wins = 0;
	let losses = 0;
	let ties = 0;
	const pointsFor: number[] = [];
	const pointsAgainst: number[] = [];
	for (const match of matches) {
		let ownScore: number | null = null;
		let opponentScore: number | null = null;
		if (league === "FTC") {
			const assignments = Array.isArray(match.teams) ? match.teams as Record<string, unknown>[] : [];
			const assignment = assignments.find((team) => String(team.teamNumber) === teamNumber);
			const station = typeof assignment?.station === "string" ? assignment.station.toLowerCase() : "";
			if (station.startsWith("red")) {
				ownScore = nonnegativeScore(match.scoreRedFinal);
				opponentScore = nonnegativeScore(match.scoreBlueFinal);
			} else if (station.startsWith("blue")) {
				ownScore = nonnegativeScore(match.scoreBlueFinal);
				opponentScore = nonnegativeScore(match.scoreRedFinal);
			}
		} else {
			const alliances = typeof match.alliances === "object" && match.alliances !== null
				? match.alliances as Record<string, unknown>
				: {};
			const red = typeof alliances.red === "object" && alliances.red !== null ? alliances.red as Record<string, unknown> : {};
			const blue = typeof alliances.blue === "object" && alliances.blue !== null ? alliances.blue as Record<string, unknown> : {};
			const redTeams = Array.isArray(red.team_keys) ? red.team_keys : [];
			const blueTeams = Array.isArray(blue.team_keys) ? blue.team_keys : [];
			if (redTeams.includes(`frc${teamNumber}`)) {
				ownScore = nonnegativeScore(red.score);
				opponentScore = nonnegativeScore(blue.score);
			} else if (blueTeams.includes(`frc${teamNumber}`)) {
				ownScore = nonnegativeScore(blue.score);
				opponentScore = nonnegativeScore(red.score);
			}
		}
		if (ownScore === null || opponentScore === null) continue;
		pointsFor.push(ownScore);
		pointsAgainst.push(opponentScore);
		if (ownScore > opponentScore) wins++;
		else if (ownScore < opponentScore) losses++;
		else ties++;
	}
	const matchCount = wins + losses + ties;
	const average = (scores: number[]) => scores.length
		? (scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(1)
		: null;
	return {
		wins,
		losses,
		ties,
		matchCount,
		winPercentage: matchCount ? `${((wins + ties / 2) / matchCount * 100).toFixed(1)}%` : null,
		averagePointsFor: average(pointsFor),
		averagePointsAgainst: average(pointsAgainst),
	};
}

function nonnegativeScore(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function eventPerformance(
	league: League,
	teamNumber: string,
	matches: Record<string, unknown>[],
	events: Record<string, unknown>[],
): EventPerformance[] {
	const eventDetails = new Map<string, { name: string; date: string | null }>();
	for (const event of events) {
		const code = textValue(event, ["code", "key", "eventCode", "event_key"]);
		if (!code) continue;
		eventDetails.set(code, {
			name: textValue(event, ["name", "eventName"]) || code,
			date: textValue(event, ["dateStart", "start_date", "startDate"]),
		});
	}

	const matchGroups = new Map<string, Record<string, unknown>[]>();
	for (const match of matches) {
		const code = textValue(match, ["eventCode", "event_key", "eventKey"]);
		if (!code) continue;
		const group = matchGroups.get(code) || [];
		group.push(match);
		matchGroups.set(code, group);
	}

	return [...matchGroups.entries()].map(([eventCode, eventMatches]) => {
		const details = eventDetails.get(eventCode);
		const auto = league === "FTC"
			? averageAllianceScore(eventMatches, teamNumber, "Auto")
			: averageFrcScore(eventMatches, `frc${teamNumber}`, "autoPoints");
		const teleop = league === "FTC"
			? averageAllianceScore(eventMatches, teamNumber, "Teleop")
			: averageFrcScore(eventMatches, `frc${teamNumber}`, "teleopPoints");
		return {
			eventCode,
			eventName: details?.name || eventCode,
			eventDate: details?.date || null,
			auto: auto.average,
			teleop: teleop.average,
		};
	}).filter((event) => event.auto !== null || event.teleop !== null)
		.sort((first, second) => (first.eventDate || "").localeCompare(second.eventDate || "") || first.eventName.localeCompare(second.eventName));
}

function validMonth(value: unknown): value is string {
	return typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

function validImageUrl(value: unknown): value is string {
	if (typeof value !== "string" || value.length > 2048) return false;
	try {
		const url = new URL(value);
		return url.protocol === "https:" || url.protocol === "http:";
	} catch {
		return false;
	}
}

function validRobotImageUrl(value: unknown): value is string {
	if (validImageUrl(value)) return true;
	return typeof value === "string" &&
		value.length <= 250_000 &&
		/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

function summarizeRobotImages(images: RobotImage[]) {
	return images.map(({ id, url }) => ({ id, uploaded: url.startsWith("data:image/") }));
}

async function fetchFtc<T>(
	path: string,
	authorization: string,
): Promise<FtcResponse<T>> {
	try {
		const response = await fetch(`${FTC_API_BASE}/${path}`, {
			headers: {
				Accept: "application/json",
				Authorization: authorization,
			},
			signal: AbortSignal.timeout(10000),
		});

		if (!response.ok) {
			return {
				data: null,
				status: response.status,
				warning: `FTC API returned ${response.status} for ${path}`,
			};
		}

		return { data: (await response.json()) as T, status: response.status };
	} catch (error) {
		return {
			data: null,
			status: 502,
			warning: `FTC API request failed for ${path}: ${error instanceof Error ? error.message : "unknown error"}`,
		};
	}
}

async function fetchTba<T>(path: string, authKey: string): Promise<FtcResponse<T>> {
	try {
		const response = await fetch(`${TBA_API_BASE}/${path}`, {
			headers: {
				Accept: "application/json",
				"X-TBA-Auth-Key": authKey,
			},
			signal: AbortSignal.timeout(10000),
		});
		if (!response.ok) {
			return {
				data: null,
				status: response.status,
				warning: `The Blue Alliance API returned ${response.status} for ${path}`,
			};
		}
		return { data: (await response.json()) as T, status: response.status };
	} catch (error) {
		return {
			data: null,
			status: 502,
			warning: `The Blue Alliance API request failed for ${path}: ${error instanceof Error ? error.message : "unknown error"}`,
		};
	}
}

export async function loader({ request, params, context }: Route.LoaderArgs) {
	const env = context.get(cloudflareContext).env as FtcEnv;
	const teamNumber = params.teamNumber?.trim();
	const url = new URL(request.url);
	const season = url.searchParams.get("season")?.trim() || DEFAULT_SEASON;
	const league = getLeague(url);
	const tbaAuthKey = env.TBA_AUTH_KEY;

	if (!env.CLERK_SECRET_KEY) {
		return json({ error: "Server authentication is not configured." }, 503);
	}

	const session = await authenticate(request, env);
	if (!session) return json({ error: "Authentication required." }, 401);
	if (!env.SCOUTING_DB) return json({ error: "Shared scouting storage is not configured." }, 503);
	const organization = await getOrganizationMembership(env.SCOUTING_DB, session.sub);

	if (!league) return json({ error: "Choose FTC or FRC." }, 400);
	if (league === "FTC" && !getFtcAuthorization(env)) {
		return json({ error: "FTC API credentials are not configured." }, 503);
	}
	if (league === "FRC" && !tbaAuthKey) {
		return json({ error: "The Blue Alliance API key is not configured on the server." }, 503);
	}

	if (!teamNumber || !/^\d{1,6}$/.test(teamNumber)) {
		return json({ error: `Enter a valid ${league} team number.` }, 400);
	}
	const dbTeamNumber = league === "FRC" ? `frc:${teamNumber}` : teamNumber;
	let teamProfile: Record<string, unknown> | null = null;
	let eventsData: Record<string, unknown> | Record<string, unknown>[] | null = null;
	let awardsData: Record<string, unknown> | Record<string, unknown>[] | null = null;
	let matchesData: Record<string, unknown>[] = [];
	let eventRecords: Record<string, unknown>[] = [];
	let warnings: string[] = [];
	let auto: { average: string | null; matchCount: number };
	let teleop: { average: string | null; matchCount: number };

	if (league === "FTC") {
		const authorization = getFtcAuthorization(env);
		if (!authorization) return json({ error: "FTC API credentials are not configured." }, 503);
		const encodedTeamNumber = encodeURIComponent(teamNumber);
		let [team, events, awards] = await Promise.all([
			fetchFtc<Record<string, unknown>>(`${season}/teams?teamNumber=${encodedTeamNumber}`, authorization),
			fetchFtc<Record<string, unknown>>(`${season}/events?teamNumber=${encodedTeamNumber}`, authorization),
			fetchFtc<Record<string, unknown>>(`${season}/awards/${encodedTeamNumber}`, authorization),
		]);
		let teamProfileWarning: string | null = null;
		if (!team.data && team.status === 404 && season === "2026") {
			const previousSeasonTeam = await fetchFtc<Record<string, unknown>>(`2025/teams?teamNumber=${encodedTeamNumber}`, authorization);
			if (previousSeasonTeam.data) {
				team = previousSeasonTeam;
				teamProfileWarning = "FIRST has not returned this team's 2026–27 profile yet; showing its available 2025–26 team details. Event and match data remains limited to the selected season.";
			}
		}
		eventRecords = listFrom<Record<string, unknown>>(events.data, "events");
		const eventCodes = eventRecords
			.map((event) => event.code)
			.filter((code): code is string => typeof code === "string");
		const matchRequests = eventCodes.flatMap((eventCode) =>
			(["qual", "playoff"] as const).map((tournamentLevel) => ({ eventCode, tournamentLevel })),
		);
		const matchResponses = await Promise.all(matchRequests.map(({ eventCode, tournamentLevel }) =>
			fetchFtc<Record<string, unknown>>(
				`${season}/schedule/${encodeURIComponent(eventCode)}/${tournamentLevel}/hybrid`,
				authorization,
			),
		));
		matchesData = matchResponses.flatMap((response, index) =>
			listFrom<Record<string, unknown>>(response.data, "schedule")
				.filter((match) => {
					const teams = Array.isArray(match.teams) ? match.teams as Record<string, unknown>[] : [];
					return teams.some((team) => String(team.teamNumber) === teamNumber);
				})
				.map((match) => ({ ...match, eventCode: matchRequests[index].eventCode })),
		);
		warnings = [team, events, awards, ...matchResponses]
			.map((response) => response.warning)
			.filter((warning): warning is string => Boolean(warning));
		if (teamProfileWarning) warnings.push(teamProfileWarning);
		if (!team.data && team.status === 404) return json({ error: `FTC team ${teamNumber} was not found for season ${season}.` }, 404);
		const teamRecords = listFrom<Record<string, unknown>>(team.data, "teams");
		teamProfile = teamRecords[0] || team.data;
		eventsData = events.data;
		awardsData = awards.data;
		auto = averageAllianceScore(matchesData, teamNumber, "Auto");
		teleop = averageAllianceScore(matchesData, teamNumber, "Teleop");
	} else {
		if (!tbaAuthKey) return json({ error: "The Blue Alliance API key is not configured on the server." }, 503);
		const teamKey = `frc${teamNumber}`;
		const encodedTeamKey = encodeURIComponent(teamKey);
		const year = encodeURIComponent(season);
		const [team, events, awards, matches] = await Promise.all([
			fetchTba<Record<string, unknown>>(`team/${encodedTeamKey}`, tbaAuthKey),
			fetchTba<Record<string, unknown>[]>(`team/${encodedTeamKey}/events/${year}`, tbaAuthKey),
			fetchTba<Record<string, unknown>[]>(`team/${encodedTeamKey}/awards/${year}`, tbaAuthKey),
			fetchTba<Record<string, unknown>[]>(`team/${encodedTeamKey}/matches/${year}`, tbaAuthKey),
		]);
		if (team.status === 401 || team.status === 403) {
			return json({ error: "The Blue Alliance rejected the configured API key. Check the TBA_AUTH_KEY Worker secret." }, 503);
		}
		if (!team.data && team.status === 404) return json({ error: `FRC team ${teamNumber} was not found.` }, 404);
		teamProfile = team.data;
		eventsData = events.data;
		eventRecords = events.data || [];
		awardsData = awards.data;
		matchesData = matches.data || [];
		warnings = [team, events, awards, matches]
			.map((response) => response.warning)
			.filter((warning): warning is string => Boolean(warning));
		auto = averageFrcScore(matchesData, teamKey, "autoPoints");
		teleop = averageFrcScore(matchesData, teamKey, "teleopPoints");
	}

	const customEvents = await getCustomEvents(env.SCOUTING_DB, dbTeamNumber, season);
	const eventNames = new Map<string, string>();
	for (const event of eventRecords) {
		const code = textValue(event, ["code", "key", "eventCode", "event_key"]);
		if (code) eventNames.set(code, textValue(event, ["name", "eventName"]) || code);
	}
	for (const event of customEvents) eventNames.set(event.code, event.name);

	let eventNoteRows: { event_code: string; category: string; content: string; attributions: NoteAttribution[]; created_at: string }[] = [];
	let eventNoteDocumentsUnavailable = false;
	if (organization) try {
		const documents = await env.SCOUTING_DB.prepare(`SELECT event_code, category, content, attributions, updated_at AS created_at
			FROM event_note_documents WHERE organization_id = ? AND league = ? AND season = ? ORDER BY updated_at, event_code, category`)
			.bind(organization.organization_id, league, season)
			.all<{ event_code: string; category: string; content: string; attributions: string; created_at: string }>();
		eventNoteRows = documents.results.map((document) => ({
			event_code: document.event_code,
			category: document.category,
			content: document.content,
			attributions: parseNoteAttributions(document.attributions, document.content),
			created_at: document.created_at,
		}));
	} catch (error) {
		if (!(error instanceof Error) || !/no such table:\s*event_note_documents/i.test(error.message)) throw error;
		eventNoteDocumentsUnavailable = true;
		console.error(JSON.stringify({ message: "Shared contributor event notes are unavailable because migration 0024 is not applied" }));
		const legacyNotes = await env.SCOUTING_DB.prepare(`SELECT event_code, category, note, updated_by_account_name AS contributor_name, updated_at AS created_at
			FROM event_notes WHERE organization_id = ? AND league = ? AND season = ? ORDER BY updated_at`)
			.bind(organization.organization_id, league, season)
			.all<{ event_code: string; category: string; note: string; contributor_name: string; created_at: string }>();
		eventNoteRows = legacyNotes.results.map((note) => ({
			event_code: note.event_code,
			category: note.category,
			content: note.note,
			attributions: note.note ? [{ text: note.note, contributorId: "", contributorName: note.contributor_name }] : [],
			created_at: note.created_at,
		}));
	}

	let qualificationNoteRows: { id: string; event_code: string; match_key: string; phase: string; note: string; contributor_name: string; created_at: string }[] = [];
	let qualificationNoteEntriesUnavailable = false;
	if (organization) try {
		const entries = await env.SCOUTING_DB.prepare(`SELECT id, event_code, match_key, phase, note, contributor_name, created_at
			FROM event_match_scouting_notes WHERE organization_id = ? AND league = ? AND season = ? ORDER BY created_at, id`)
			.bind(organization.organization_id, league, season)
			.all<{ id: string; event_code: string; match_key: string; phase: string; note: string; contributor_name: string; created_at: string }>();
		qualificationNoteRows = entries.results;
	} catch (error) {
		if (!(error instanceof Error) || !/no such table:\s*event_match_scouting_notes/i.test(error.message)) throw error;
		qualificationNoteEntriesUnavailable = true;
		console.error(JSON.stringify({ message: "Contributor qualification notes are unavailable because migration 0019 is not applied" }));
		const legacyNotes = await env.SCOUTING_DB.prepare(`SELECT event_code, match_key, phase, note, updated_by_account_name AS contributor_name, updated_at AS created_at
			FROM event_match_scouting WHERE organization_id = ? AND league = ? AND season = ? ORDER BY updated_at`)
			.bind(organization.organization_id, league, season)
			.all<{ event_code: string; match_key: string; phase: string; note: string; contributor_name: string; created_at: string }>();
		qualificationNoteRows = legacyNotes.results.map((note) => ({ ...note, id: `legacy:${note.event_code}:${note.match_key}:${note.phase}` }));
	}
	const noteMentions = {
		eventNotes: eventNoteRows.filter((note) => mentionsTeamNumber(note.content, teamNumber)).map((note) => ({
			...note,
			eventName: eventNames.get(note.event_code) || note.event_code,
		})),
		qualificationNotes: qualificationNoteRows.filter((note) => mentionsTeamNumber(note.note, teamNumber) && /^qual-\d{1,4}$/.test(note.match_key))
			.map((note) => ({
				...note,
				eventName: eventNames.get(note.event_code) || note.event_code,
				qualificationNumber: Number(note.match_key.slice(5)),
			})),
	};
	if (eventNoteDocumentsUnavailable) warnings.push("General event notes are using legacy attribution until database migration 0024 is applied.");
	if (qualificationNoteEntriesUnavailable) warnings.push("Qualification notes are using legacy attribution until database migration 0019 is applied.");

	return json({
		league,
		teamNumber,
		season,
		team: teamProfile,
		socialLinks: await getSocialLinks(env.SCOUTING_DB, league, dbTeamNumber),
		events: eventsData,
		awards: awardsData,
		matches: matchesData,
		overrides: organization ? await getOverrides(env.SCOUTING_DB, organization.organization_id, dbTeamNumber, season) : {},
		selectedEvents: await getSelectedEvents(env.SCOUTING_DB, dbTeamNumber, season),
		customEvents,
		performance: { auto, teleop, record: seasonRecord(league, matchesData, teamNumber) },
		performanceByEvent: eventPerformance(league, teamNumber, matchesData, eventRecords),
		noteMentions,
		robots: await getRobots(env.SCOUTING_DB, dbTeamNumber, season),
		warnings,
		meta: {
			fetchedAt: new Date().toISOString(),
			source: league === "FTC" ? "FIRST Tech Challenge API" : "The Blue Alliance API v3",
			editableFields: [...EDITABLE_FIELDS],
		},
	});
}

export async function action({ request, params, context }: Route.ActionArgs) {
	const env = context.get(cloudflareContext).env as FtcEnv;
	const teamNumber = params.teamNumber?.trim();
	const url = new URL(request.url);
	const season = url.searchParams.get("season")?.trim() || DEFAULT_SEASON;
	const league = getLeague(url);

	if (!env.CLERK_SECRET_KEY) return json({ error: "Server authentication is not configured." }, 503);
	const session = await authenticate(request, env);
	if (!session) return json({ error: "Authentication required." }, 401);
	if (!env.SCOUTING_DB || typeof env.SCOUTING_DB.prepare !== "function") {
		return json({ error: "Shared scouting storage is not configured." }, 503);
	}
	const organization = await getOrganizationMembership(env.SCOUTING_DB, session.sub);
	if (!league) return json({ error: "Choose FTC or FRC." }, 400);
	if (!teamNumber || !/^\d{1,6}$/.test(teamNumber)) return json({ error: `Enter a valid ${league} team number.` }, 400);
	const dbTeamNumber = league === "FRC" ? `frc:${teamNumber}` : teamNumber;

	let body: { field?: unknown; value?: unknown; socials?: unknown; eventCode?: unknown; eventName?: unknown; eventDate?: unknown; selected?: unknown; robotId?: unknown; robotName?: unknown; description?: unknown; imageUrls?: unknown; startMonth?: unknown; endMonth?: unknown; scoringCapabilities?: unknown; auto?: unknown };
	try {
		body = (await request.json()) as { field?: unknown; value?: unknown };
	} catch {
		return json({ error: "Invalid edit payload." }, 400);
	}
	const isRobotScoutingEdit = body.field === "robot" || body.field === "robotAuto";
	if (!isRobotScoutingEdit) {
		if (!organization) return json({ error: "Join an organization before editing team settings." }, 403);
		if (organization.role !== "mentor") return json({ error: "Only organization mentors can edit team settings." }, 403);
		const enabledTeam = await env.SCOUTING_DB.prepare(`SELECT team_number FROM organization_teams
			WHERE organization_id = ? AND league = ? AND team_number = ?`)
			.bind(organization.organization_id, league, teamNumber)
			.first<{ team_number: string }>();
		if (!enabledTeam) return json({ error: `${league} team ${teamNumber} is not enabled for your organization.` }, 403);
	}

	if (body.field === "socialLinks") {
		if (typeof body.socials !== "object" || body.socials === null) return json({ error: "Enter valid team social links." }, 400);
		const submitted = body.socials as Record<string, unknown>;
		const socialLinks = {} as SocialLinks;
		for (const platform of SOCIAL_PLATFORMS) {
			const value = submitted[platform];
			if (typeof value !== "string" || value.length > 2048) return json({ error: `Enter a valid ${platform} link.` }, 400);
			const trimmed = value.trim();
			if (trimmed && (platform === "email"
				? trimmed.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
				: !validImageUrl(trimmed))) {
				return json({ error: platform === "email" ? "Enter a valid email address." : `Enter a valid ${platform} URL using http or https.` }, 400);
			}
			socialLinks[platform] = trimmed;
		}

		try {
			const actor = await getAuditActor(env, session.sub, getLocalContributorName(request), true);
			const previousLinks = await getSocialLinks(env.SCOUTING_DB, league, dbTeamNumber);
			await env.SCOUTING_DB.batch([...SOCIAL_PLATFORMS.map((platform) => {
				const value = socialLinks[platform];
				return value
					? env.SCOUTING_DB!.prepare(`INSERT INTO team_social_links (league, team_number, platform, value, updated_at)
						VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
						ON CONFLICT(league, team_number, platform) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
						.bind(league, dbTeamNumber, platform, value)
					: env.SCOUTING_DB!.prepare("DELETE FROM team_social_links WHERE league = ? AND team_number = ? AND platform = ?")
						.bind(league, dbTeamNumber, platform);
			}), auditStatement(env.SCOUTING_DB, actor, "Updated team social links", `${league} ${teamNumber} / ${season}`,
				JSON.stringify(previousLinks, null, 2), JSON.stringify(socialLinks, null, 2))]);
		} catch (error) {
			return json({ error: `Could not save team social links: ${error instanceof Error ? error.message : "database error"}` }, 503);
		}
		return json({ socialLinks: await getSocialLinks(env.SCOUTING_DB, league, dbTeamNumber) });
	}

	if (body.field === "eventSelection") {
		if (typeof body.eventCode !== "string" || typeof body.eventName !== "string" || typeof body.selected !== "boolean") return json({ error: "Invalid event selection." }, 400);
		const identity = await getUserIdentity(env, session.sub, getLocalContributorName(request));
		const previous = await env.SCOUTING_DB.prepare("SELECT event_name FROM selected_events WHERE team_number = ? AND season = ? AND event_code = ?")
			.bind(dbTeamNumber, season, body.eventCode).first<{ event_name: string }>();
		const edit = body.selected
			? env.SCOUTING_DB.prepare(`INSERT INTO selected_events (team_number, season, event_code, event_name, added_by, added_by_first_name, added_by_last_initial, added_by_account_name)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(team_number, season, event_code) DO NOTHING`)
				.bind(dbTeamNumber, season, body.eventCode, body.eventName.slice(0, 500), session.sub, identity.firstName, identity.lastInitial, identity.accountName)
			: env.SCOUTING_DB.prepare("DELETE FROM selected_events WHERE team_number = ? AND season = ? AND event_code = ? AND added_by = ?")
				.bind(dbTeamNumber, season, body.eventCode, session.sub);
		await env.SCOUTING_DB.batch([
			edit,
			auditStatement(env.SCOUTING_DB, { userId: session.sub, accountName: identity.accountName, email: identity.email },
				body.selected ? "Added team event" : "Removed team event",
				`${league} ${teamNumber} / ${season}: ${body.eventName.slice(0, 200)} (${body.eventCode.slice(0, 120)})`,
				JSON.stringify({ selected: Boolean(previous), eventName: previous?.event_name || null }),
				JSON.stringify({ selected: body.selected, eventName: body.selected ? body.eventName.slice(0, 500) : null })),
		]);
		return json({ selectedEvents: await getSelectedEvents(env.SCOUTING_DB, dbTeamNumber, season) });
	}

	if (body.field === "customEvent") {
		if (typeof body.eventName !== "string" || !body.eventName.trim() || body.eventName.length > 200) {
			return json({ error: "Enter an event name." }, 400);
		}
		const identity = await getUserIdentity(env, session.sub, getLocalContributorName(request));
		const eventCode = `custom-${crypto.randomUUID()}`;
		if (body.eventDate !== undefined && (typeof body.eventDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.eventDate))) return json({ error: "Enter a valid event date." }, 400);
		try {
			await env.SCOUTING_DB.batch([
				env.SCOUTING_DB.prepare(`INSERT INTO custom_events (team_number, season, event_code, event_name, event_date, created_by, created_by_first_name, created_by_last_initial, created_by_account_name)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(team_number, season, event_code) DO UPDATE SET event_name = excluded.event_name, event_date = excluded.event_date`)
					.bind(dbTeamNumber, season, eventCode, body.eventName.trim(), body.eventDate || null, session.sub, identity.firstName, identity.lastInitial, identity.accountName),
				auditStatement(env.SCOUTING_DB, { userId: session.sub, accountName: identity.accountName, email: identity.email }, "Created custom team event",
					`${league} ${teamNumber} / ${season}: ${body.eventName.trim()} (${eventCode})`,
					null, JSON.stringify({ name: body.eventName.trim(), date: body.eventDate || null }, null, 2)),
			]);
		} catch (error) {
			return json({ error: `Could not create event: ${error instanceof Error ? error.message : "database error"}` }, 503);
		}
		return json({ customEvents: await getCustomEvents(env.SCOUTING_DB, dbTeamNumber, season) });
	}

	if (body.field === "robotAuto") {
		if (league !== "FTC" || season !== "2026") return json({ error: "Autonomous paths are available for 2026–27 FTC only." }, 400);
		if (typeof body.robotId !== "string" || !body.robotId || body.robotId.length > 100) return json({ error: "Choose a valid robot." }, 400);
		if (typeof body.auto === "object" && body.auto !== null && "delete" in body.auto && body.auto.delete === true) {
			const autoId = "id" in body.auto && typeof body.auto.id === "string" ? body.auto.id : "";
			if (!autoId) return json({ error: "Choose a valid autonomous path to delete." }, 400);
			try {
				const existing = await env.SCOUTING_DB.prepare("SELECT name, autos FROM robot_entries WHERE id = ? AND team_number = ? AND season = ?")
					.bind(body.robotId, dbTeamNumber, season)
					.first<{ name: string; autos: string }>();
				if (!existing) return json({ error: "Robot entry not found." }, 404);
				const previousAutos = parseRobotAutos(existing.autos);
				const nextAutos = previousAutos.filter((auto) => auto.id !== autoId);
				if (nextAutos.length === previousAutos.length) return json({ error: "Autonomous path not found." }, 404);
				const identity = await getUserIdentity(env, session.sub, getLocalContributorName(request));
				await env.SCOUTING_DB.batch([
					env.SCOUTING_DB.prepare("UPDATE robot_entries SET autos = ?, updated_at = CURRENT_TIMESTAMP, updated_by_account_name = ? WHERE id = ? AND team_number = ? AND season = ?")
						.bind(JSON.stringify(nextAutos), identity.accountName, body.robotId, dbTeamNumber, season),
					auditStatement(env.SCOUTING_DB, { userId: session.sub, accountName: identity.accountName, email: identity.email }, "Removed robot autonomous path",
						`${league} ${teamNumber} / ${season}: ${existing.name || "Unnamed robot"} / ${autoId}`,
						JSON.stringify(previousAutos.find((auto) => auto.id === autoId)), JSON.stringify(null)),
				]);
			} catch (error) {
				return json({ error: `Could not remove autonomous path: ${error instanceof Error ? error.message : "database error"}` }, 503);
			}
			return json({ robots: await getRobots(env.SCOUTING_DB, dbTeamNumber, season) });
		}

		const auto = validateRobotAuto(body.auto);
		if (!auto) return json({ error: "Add at least two valid path points and an optional valid name and score." }, 400);
		try {
			const existing = await env.SCOUTING_DB.prepare("SELECT name, autos FROM robot_entries WHERE id = ? AND team_number = ? AND season = ?")
				.bind(body.robotId, dbTeamNumber, season)
				.first<{ name: string; autos: string }>();
			if (!existing) return json({ error: "Robot entry not found." }, 404);
			const previousAutos = parseRobotAutos(existing.autos);
			let autoName = auto.name;
			if (!autoName) {
				const existingNames = new Set(previousAutos.map((item) => item.name));
				let suffix = 1;
				autoName = `${auto.alliance === "red" ? "Red" : "Blue"}${suffix}`;
				while (existingNames.has(autoName)) {
					suffix += 1;
					autoName = `${auto.alliance === "red" ? "Red" : "Blue"}${suffix}`;
				}
			}
			const savedAuto: RobotAuto = { ...auto, name: autoName };
			const nextAutos = [...previousAutos.filter((item) => item.id !== savedAuto.id), savedAuto];
			const identity = await getUserIdentity(env, session.sub, getLocalContributorName(request));
			await env.SCOUTING_DB.batch([
				env.SCOUTING_DB.prepare("UPDATE robot_entries SET autos = ?, updated_at = CURRENT_TIMESTAMP, updated_by_account_name = ? WHERE id = ? AND team_number = ? AND season = ?")
					.bind(JSON.stringify(nextAutos), identity.accountName, body.robotId, dbTeamNumber, season),
				auditStatement(env.SCOUTING_DB, { userId: session.sub, accountName: identity.accountName, email: identity.email }, "Saved robot autonomous path",
					`${league} ${teamNumber} / ${season}: ${existing.name || "Unnamed robot"} / ${savedAuto.name}`,
					JSON.stringify(previousAutos.find((item) => item.id === savedAuto.id) || null), JSON.stringify(savedAuto)),
			]);
		} catch (error) {
			return json({ error: `Could not save autonomous path: ${error instanceof Error ? error.message : "database error"}` }, 503);
		}
		return json({ robots: await getRobots(env.SCOUTING_DB, dbTeamNumber, season) });
	}

	if (body.field === "robot") {
		const scoringCapabilities = league === "FTC" && season === "2026"
			? body.scoringCapabilities === undefined
				? EMPTY_SCORING_CAPABILITIES
				: parseRobotScoringCapabilities(body.scoringCapabilities)
			: EMPTY_SCORING_CAPABILITIES;
		if (!scoringCapabilities) return json({ error: "Choose valid 2026–27 FTC robot scoring capabilities." }, 400);
		if (body.robotId !== undefined && (typeof body.robotId !== "string" || !body.robotId || body.robotId.length > 100)) return json({ error: "Invalid robot entry." }, 400);
		if (typeof body.robotName !== "string" || body.robotName.trim().length > 120) return json({ error: "Robot name must be 120 characters or fewer." }, 400);
		if (typeof body.description !== "string" || body.description.length > 2000) return json({ error: "Robot description must be 2,000 characters or fewer." }, 400);
		if (typeof body.startMonth !== "string" || (body.startMonth !== "" && !validMonth(body.startMonth))) return json({ error: "Choose a valid robot start month." }, 400);
		if (body.endMonth !== null && body.endMonth !== "" && !validMonth(body.endMonth)) return json({ error: "Choose a valid robot end month." }, 400);
		const endMonth = typeof body.endMonth === "string" && body.endMonth ? body.endMonth : null;
		if (endMonth && body.startMonth && endMonth < body.startMonth) return json({ error: "Robot end month cannot be before its start month." }, 400);
		if (!Array.isArray(body.imageUrls) || body.imageUrls.length > 5 || !body.imageUrls.every((image) =>
			typeof image === "object" &&
			image !== null &&
			"id" in image &&
			typeof image.id === "string" &&
			image.id.length > 0 &&
			image.id.length <= 100 &&
			"url" in image &&
			validRobotImageUrl(image.url)
		)) return json({ error: "Add up to 5 uploaded robot photos or existing http/https image links." }, 400);
		const submittedImages = body.imageUrls as { id: string; url: string }[];
		if (new Set(submittedImages.map((image) => image.id)).size !== submittedImages.length) return json({ error: "Robot photos must have unique IDs." }, 400);

		try {
			const identity = await getUserIdentity(env, session.sub, getLocalContributorName(request));
			if (typeof body.robotId === "string") {
				const existing = await env.SCOUTING_DB.prepare("SELECT name, description, image_urls, start_month, end_month, scoring_capabilities FROM robot_entries WHERE id = ? AND team_number = ? AND season = ?")
					.bind(body.robotId, dbTeamNumber, season)
					.first<{ name: string; description: string; image_urls: string; start_month: string; end_month: string | null; scoring_capabilities: string }>();
				if (!existing) return json({ error: "Robot entry not found." }, 404);
				const existingImages = parseRobotImages(existing.image_urls);
				const existingById = new Map(existingImages.map((image) => [image.id, image]));
				if (submittedImages.some((image) => {
					const savedImage = existingById.get(image.id);
					return savedImage
						? savedImage.url !== image.url && !image.url.startsWith("data:image/jpeg;base64,")
						: !image.url.startsWith("data:image/jpeg;base64,");
				})) return json({ error: "Upload new robot photos from your device; existing photo links cannot be replaced." }, 400);
				const images: RobotImage[] = submittedImages.map((image) => {
					const savedImage = existingById.get(image.id);
					if (savedImage) return { ...savedImage, url: image.url };
					return {
						id: image.id,
						url: image.url,
						addedBy: session.sub,
						displayName: identity.accountName,
					};
				});
				const result = await env.SCOUTING_DB.batch([
					env.SCOUTING_DB.prepare(`UPDATE robot_entries
					SET name = ?, description = ?, image_urls = ?, start_month = ?, end_month = ?, scoring_capabilities = ?,
						updated_at = CURRENT_TIMESTAMP, updated_by_account_name = ?
					WHERE id = ? AND team_number = ? AND season = ?`)
						.bind(body.robotName.trim(), body.description.trim(), JSON.stringify(images), body.startMonth, endMonth, JSON.stringify(scoringCapabilities), identity.accountName, body.robotId, dbTeamNumber, season),
					auditStatement(env.SCOUTING_DB, { userId: session.sub, accountName: identity.accountName, email: identity.email }, "Updated robot entry",
						`${league} ${teamNumber} / ${season}: ${body.robotName.trim()} (${body.robotId})`,
						JSON.stringify({
							name: existing.name,
							description: existing.description,
							images: summarizeRobotImages(parseRobotImages(existing.image_urls)),
							startMonth: existing.start_month,
							endMonth: existing.end_month,
							scoringCapabilities: parseRobotScoringCapabilities(JSON.parse(existing.scoring_capabilities)) || EMPTY_SCORING_CAPABILITIES,
						}, null, 2),
						JSON.stringify({
							name: body.robotName.trim(),
							description: body.description.trim(),
							images: summarizeRobotImages(images),
							startMonth: body.startMonth,
							endMonth,
							scoringCapabilities,
						}, null, 2)),
				]);
				if (!result[0].meta.changes) return json({ error: "Robot entry not found." }, 404);
			} else {
				await env.SCOUTING_DB.batch([
					env.SCOUTING_DB.prepare(`INSERT INTO robot_entries
						(id, team_number, season, name, description, image_urls, start_month, end_month, scoring_capabilities, updated_at, updated_by_account_name)
						VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)`)
						.bind(crypto.randomUUID(), dbTeamNumber, season, body.robotName.trim(), body.description.trim(), JSON.stringify([]), body.startMonth, endMonth, JSON.stringify(scoringCapabilities), identity.accountName),
					auditStatement(env.SCOUTING_DB, { userId: session.sub, accountName: identity.accountName, email: identity.email }, "Created robot entry",
						`${league} ${teamNumber} / ${season}: ${body.robotName.trim()}`,
						null,
						JSON.stringify({ name: body.robotName.trim(), description: body.description.trim(), images: [], startMonth: body.startMonth, endMonth, scoringCapabilities }, null, 2)),
				]);
			}
		} catch (error) {
			return json({ error: `Could not ${body.robotId ? "update" : "save"} robot: ${error instanceof Error ? error.message : "database error"}` }, 503);
		}
		return json({ robots: await getRobots(env.SCOUTING_DB, dbTeamNumber, season) });
	}

	if (typeof body.field !== "string" || !EDITABLE_FIELDS.has(body.field) || typeof body.value !== "string" || body.value.length > 500) {
		return json({ error: "Invalid editable field or value." }, 400);
	}
	if (!organization) return json({ error: "Join an organization before editing team settings." }, 403);
	const identity = await getUserIdentity(env, session.sub, getLocalContributorName(request));

	try {
		const previous = await env.SCOUTING_DB.prepare("SELECT value FROM team_overrides WHERE organization_id = ? AND team_number = ? AND season = ? AND field = ?")
			.bind(organization.organization_id, dbTeamNumber, season, body.field).first<{ value: string }>();
		await env.SCOUTING_DB.batch([
			env.SCOUTING_DB
				.prepare(`INSERT INTO team_overrides (organization_id, team_number, season, field, value, updated_by, updated_by_first_name, updated_by_last_initial, updated_by_account_name, updated_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
				ON CONFLICT(organization_id, team_number, season, field) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_by_first_name = excluded.updated_by_first_name, updated_by_last_initial = excluded.updated_by_last_initial, updated_by_account_name = excluded.updated_by_account_name, updated_at = excluded.updated_at`)
				.bind(organization.organization_id, dbTeamNumber, season, body.field, body.value.trim(), session.sub, identity.firstName, identity.lastInitial, identity.accountName),
			auditStatement(env.SCOUTING_DB, { userId: session.sub, accountName: identity.accountName, email: identity.email }, "Updated team notes",
				`${league} ${teamNumber} / ${season}: ${body.field}`,
				previous?.value ?? null, body.value.trim()),
		]);
	} catch (error) {
		return json({ error: `Could not save edit: ${error instanceof Error ? error.message : "database error"}` }, 503);
	}

	return json({ overrides: await getOverrides(env.SCOUTING_DB, organization.organization_id, dbTeamNumber, season) });
}
