import { verifyToken } from "@clerk/backend";
import type { Route } from "./+types/api.leaderboard";
import { cloudflareContext } from "../cloudflare-context";
import { getOrganizationMembership } from "../organizations.server";

type ApiObject = Record<string, unknown>;
type RankedTeam = {
	teamNumber: string;
	name: string;
	logoUrl: string | null;
	rank: number;
	rankingPoints: number | null;
	wins: number | null;
	losses: number | null;
	ties: number | null;
};
type CachedRank = { teamNumber: string; rank: number };
type TeamAverage = { averageAuto: number | null; averageTeleop: number | null };
type ScoreTotals = { auto: number; autoMatches: number; teleop: number; teleopMatches: number };
type LeaderboardEnv = Env & {
	CLERK_SECRET_KEY?: string;
	FTC_API_AUTH?: string;
	FTC_API_USERNAME?: string;
	FTC_API_KEY?: string;
	SCOUTING_DB?: D1Database;
};

const FTC_API_BASE = "https://ftc-api.firstinspires.org/v2.0";
const WINTERBERRY_REGION_CODE = "USIA";
const WINTERBERRY_LEAGUE_CODE = "WINB";
const DEFAULT_SEASON = "2026";

function json(data: unknown, status = 200) {
	return Response.json(data, { status, headers: { "cache-control": "private, no-store" } });
}

function getFtcAuthorization(env: LeaderboardEnv) {
	if (env.FTC_API_AUTH) return env.FTC_API_AUTH.startsWith("Basic ") ? env.FTC_API_AUTH : `Basic ${env.FTC_API_AUTH}`;
	if (env.FTC_API_USERNAME && env.FTC_API_KEY) return `Basic ${btoa(`${env.FTC_API_USERNAME}:${env.FTC_API_KEY}`)}`;
	return null;
}

function stringField(record: ApiObject, keys: string[]) {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.trim()) return value.trim();
		if (typeof value === "number") return String(value);
	}
	return "";
}

function numericField(record: ApiObject, key: string) {
	const value = record[key];
	if (typeof value !== "number" && typeof value !== "string") return null;
	const number = Number(value);
	return Number.isInteger(number) && number >= 0 ? number : null;
}

function decimalField(record: ApiObject, keys: string[]) {
	for (const key of keys) {
		const value = record[key];
		if (typeof value !== "number" && typeof value !== "string") continue;
		const number = Number(value);
		if (Number.isFinite(number) && number >= 0) return number;
	}
	return null;
}

function logoField(record: ApiObject) {
	const value = stringField(record, ["logoUrl", "logoURL", "teamLogo", "logo"]);
	if (!value) return null;
	try {
		const url = new URL(value);
		return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
	} catch {
		return null;
	}
}

function allianceScore(match: ApiObject, alliance: "red" | "blue", phase: "auto" | "teleop") {
	const prefix = alliance === "red" ? "scoreRed" : "scoreBlue";
	if (phase === "auto") return decimalField(match, [`${prefix}Auto`, `${prefix}Autonomous`]);
	const directScore = decimalField(match, [`${prefix}Teleop`, `${prefix}TeleOp`]);
	if (directScore !== null) return directScore;
	const driveControlled = decimalField(match, [`${prefix}DriveControlled`]);
	const endgame = decimalField(match, [`${prefix}Endgame`]);
	return driveControlled === null || endgame === null ? null : driveControlled + endgame;
}

function addScheduleAverages(scheduleData: unknown, totalsByTeam: Map<string, ScoreTotals>) {
	for (const match of records(scheduleData, "schedule")) {
		if (!stringField(match, ["tournamentLevel"]).toLowerCase().includes("qual") ||
			decimalField(match, ["scoreRedFinal"]) === null ||
			decimalField(match, ["scoreBlueFinal"]) === null) continue;
		for (const team of records({ teams: match.teams }, "teams")) {
			const teamNumber = stringField(team, ["teamNumber"]);
			const station = stringField(team, ["station"]).toLowerCase();
			if (!/^\d{1,6}$/.test(teamNumber)) continue;
			const alliance = station.startsWith("red") ? "red" : station.startsWith("blue") ? "blue" : null;
			if (!alliance) continue;
			const auto = allianceScore(match, alliance, "auto");
			const teleop = allianceScore(match, alliance, "teleop");
			const totals = totalsByTeam.get(teamNumber) || { auto: 0, autoMatches: 0, teleop: 0, teleopMatches: 0 };
			if (auto !== null) {
				totals.auto += auto;
				totals.autoMatches += 1;
			}
			if (teleop !== null) {
				totals.teleop += teleop;
				totals.teleopMatches += 1;
			}
			totalsByTeam.set(teamNumber, totals);
		}
	}
}

function averagesByTeam(totalsByTeam: Map<string, ScoreTotals>) {
	return new Map([...totalsByTeam].map(([teamNumber, totals]) => [teamNumber, {
		averageAuto: totals.autoMatches ? totals.auto / totals.autoMatches : null,
		averageTeleop: totals.teleopMatches ? totals.teleop / totals.teleopMatches : null,
	} satisfies TeamAverage]));
}

function records(value: unknown, key: string): ApiObject[] {
	if (typeof value !== "object" || value === null) return [];
	const items = (value as ApiObject)[key] ?? (value as ApiObject)[key[0].toUpperCase() + key.slice(1)];
	return Array.isArray(items) ? items.filter((item): item is ApiObject => typeof item === "object" && item !== null) : [];
}

function normalizeRankings(value: unknown): RankedTeam[] {
	return records(value, "rankings").flatMap((record) => {
		const teamNumber = stringField(record, ["teamNumber"]);
		const rank = numericField(record, "rank");
		if (!/^\d{1,6}$/.test(teamNumber) || !rank || rank < 1) return [];
		return [{
			teamNumber,
			name: stringField(record, ["teamName", "nameShort", "name"]),
			logoUrl: logoField(record),
			rank,
			rankingPoints: decimalField(record, ["rankingPoints", "sortOrder1"]),
			wins: numericField(record, "wins"),
			losses: numericField(record, "losses"),
			ties: numericField(record, "ties"),
		}];
	}).sort((first, second) => first.rank - second.rank || Number(first.teamNumber) - Number(second.teamNumber));
}

function parseCachedRanks(value: string): CachedRank[] {
	const parsed: unknown = JSON.parse(value);
	if (!Array.isArray(parsed)) throw new Error("The saved leaderboard snapshot is invalid.");
	return parsed.map((item) => {
		if (typeof item !== "object" || item === null ||
			!("teamNumber" in item) || typeof item.teamNumber !== "string" || !/^\d{1,6}$/.test(item.teamNumber) ||
			!("rank" in item) || typeof item.rank !== "number" || !Number.isInteger(item.rank) || item.rank < 1) {
			throw new Error("The saved leaderboard snapshot is invalid.");
		}
		return { teamNumber: item.teamNumber, rank: item.rank };
	});
}

async function fetchFirstApi(url: string, authorization: string) {
	const response = await fetch(url, {
		headers: { Accept: "application/json", Authorization: authorization },
		signal: AbortSignal.timeout(10000),
	});
	if (!response.ok) throw new Error(`FIRST API returned ${response.status}.`);
	return await response.json() as unknown;
}

export async function loader({ request, context }: Route.LoaderArgs) {
	const env = context.get(cloudflareContext).env as LeaderboardEnv;
	if (!env.CLERK_SECRET_KEY) return json({ error: "Server authentication is not configured." }, 503);
	if (!env.SCOUTING_DB) return json({ error: "Shared scouting storage is not configured." }, 503);
	const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
	if (!token) return json({ error: "Authentication required." }, 401);

	let session;
	try {
		session = await verifyToken(token, { secretKey: env.CLERK_SECRET_KEY });
	} catch {
		return json({ error: "Authentication required." }, 401);
	}

	try {
		const organization = await getOrganizationMembership(env.SCOUTING_DB, session.sub);
		if (!organization) return json({ activeEvent: null, leaderboard: null });
		const activeEvent = await env.SCOUTING_DB.prepare(`SELECT league, season, event_code AS eventCode, event_name AS eventName
			FROM active_events WHERE organization_id = ?`)
			.bind(organization.organization_id)
			.first<{ league: "FTC" | "FRC"; season: string; eventCode: string; eventName: string }>();

		const url = new URL(request.url);
		const view = url.searchParams.get("view") || "league";
		if (view !== "league" && view !== "event") return json({ error: "Choose the league or event leaderboard." }, 400);
		if (view === "event" && !activeEvent) return json({ activeEvent: null, leaderboard: null });
		if (view === "event" && activeEvent?.league !== "FTC") {
			return json({ activeEvent, error: "FIRST event rankings are available for FTC events. Set an active FTC event to view its standings." }, 409);
		}

		const authorization = getFtcAuthorization(env);
		if (!authorization) return json({ activeEvent, error: "FTC API credentials are not configured." }, 503);

		const season = view === "event" ? activeEvent!.season : activeEvent?.league === "FTC" ? activeEvent.season : DEFAULT_SEASON;
		const snapshotCode = view === "league" ? `LEAGUE:${WINTERBERRY_REGION_CODE}:${WINTERBERRY_LEAGUE_CODE}` : activeEvent!.eventCode;
		const rankingsPath = view === "league"
			? `${encodeURIComponent(season)}/leagues/rankings/${WINTERBERRY_REGION_CODE}/${WINTERBERRY_LEAGUE_CODE}`
			: `${encodeURIComponent(season)}/rankings/${encodeURIComponent(activeEvent!.eventCode)}`;
		const rankingsResult = await fetchFirstApi(`${FTC_API_BASE}/${rankingsPath}`, authorization)
			.then((value) => ({ value, error: null as unknown }))
			.catch((error: unknown) => ({ value: null, error }));
		if (rankingsResult.error) {
			const message = rankingsResult.error instanceof Error ? rankingsResult.error.message : "FIRST API request failed.";
			return json({ activeEvent, error: message }, 502);
		}
		const rankings = normalizeRankings(rankingsResult.value);
		if (!rankings.length) return json({ activeEvent, error: "No FIRST rankings have been published for this event yet." }, 502);
		const eventTeams = new Map<string, { name: string; logoUrl: string | null }>();
		const scheduleTotals = new Map<string, ScoreTotals>();
		let averagesWarning = false;
		let teamNamesWarning = false;
		if (view === "event") {
			const teamsUrl = `${FTC_API_BASE}/${encodeURIComponent(season)}/teams?eventCode=${encodeURIComponent(activeEvent!.eventCode)}`;
			const scheduleUrl = `${FTC_API_BASE}/${encodeURIComponent(season)}/schedule/${encodeURIComponent(activeEvent!.eventCode)}/qual/hybrid`;
			const [teamsResult, scheduleResult] = await Promise.allSettled([
				fetchFirstApi(teamsUrl, authorization),
				fetchFirstApi(scheduleUrl, authorization),
			]);
			if (teamsResult.status === "fulfilled") {
				for (const team of records(teamsResult.value, "teams")) {
					eventTeams.set(
						stringField(team, ["teamNumber"]),
						{
							name: stringField(team, ["nameShort", "nameLong", "name"]),
							logoUrl: logoField(team),
						},
					);
				}
			} else {
				teamNamesWarning = true;
				console.warn(JSON.stringify({
					message: "Could not load optional FTC event team names",
					eventCode: activeEvent!.eventCode,
					error: teamsResult.reason instanceof Error ? teamsResult.reason.message : "FTC API request failed.",
				}));
			}
			if (scheduleResult.status === "fulfilled") addScheduleAverages(scheduleResult.value, scheduleTotals);
			else {
				averagesWarning = true;
				console.warn(JSON.stringify({
					message: "Could not load FTC event match scores for leaderboard averages",
					eventCode: activeEvent!.eventCode,
					error: scheduleResult.reason instanceof Error ? scheduleResult.reason.message : String(scheduleResult.reason),
				}));
			}
		} else {
			try {
				const eventsUrl = `${FTC_API_BASE}/${encodeURIComponent(season)}/events`;
				const events = records(await fetchFirstApi(eventsUrl, authorization), "events").filter((event) => {
					const leagueCode = stringField(event, ["leagueCode"]);
					const eventType = stringField(event, ["type", "typeName"]).toLowerCase().replace(/[\s_-]/g, "");
					return leagueCode === WINTERBERRY_LEAGUE_CODE && eventType === "leaguemeet";
				});
				const scheduleResults = await Promise.allSettled(events.map(async (event) => {
					const eventCode = stringField(event, ["code"]);
					if (!eventCode) throw new Error("FIRST returned a Winterberry league meet without an event code.");
					const scheduleUrl = `${FTC_API_BASE}/${encodeURIComponent(season)}/schedule/${encodeURIComponent(eventCode)}/qual/hybrid`;
					return await fetchFirstApi(scheduleUrl, authorization);
				}));
				for (const result of scheduleResults) {
					if (result.status === "fulfilled") addScheduleAverages(result.value, scheduleTotals);
					else {
						averagesWarning = true;
						console.warn(JSON.stringify({
							message: "Could not load a FIRST Winterberry league meet schedule",
							error: result.reason instanceof Error ? result.reason.message : String(result.reason),
						}));
					}
				}
			} catch (error) {
				averagesWarning = true;
				console.warn(JSON.stringify({
					message: "Could not load FIRST Winterberry league meet averages",
					error: error instanceof Error ? error.message : String(error),
				}));
			}
		}
		const teamAverages = averagesByTeam(scheduleTotals);

		const previousSnapshot = await env.SCOUTING_DB.prepare(`SELECT rankings_json AS rankingsJson, updated_at AS updatedAt
			FROM league_leaderboard_snapshots WHERE league = ? AND season = ? AND event_code = ?`)
			.bind("FTC", season, snapshotCode)
			.first<{ rankingsJson: string; updatedAt: string }>();
		const previousRanks = previousSnapshot ? parseCachedRanks(previousSnapshot.rankingsJson) : [];
		const previousByTeam = new Map(previousRanks.map((team) => [team.teamNumber, team.rank]));
		const movers = rankings.flatMap((team) => {
			const previousRank = previousByTeam.get(team.teamNumber);
			if (previousRank === undefined || previousRank === team.rank) return [];
			return [{
				teamNumber: team.teamNumber,
				name: team.name || eventTeams.get(team.teamNumber)?.name || "",
				logoUrl: team.logoUrl || eventTeams.get(team.teamNumber)?.logoUrl || null,
				previousRank,
				rank: team.rank,
				change: previousRank - team.rank,
			}];
		}).sort((first, second) => Math.abs(second.change) - Math.abs(first.change) || first.rank - second.rank);

		const updatedAt = new Date().toISOString();
		await env.SCOUTING_DB.prepare(`INSERT INTO league_leaderboard_snapshots (league, season, event_code, rankings_json, updated_at)
			VALUES (?, ?, ?, ?, ?)
			ON CONFLICT (league, season, event_code) DO UPDATE SET rankings_json = excluded.rankings_json, updated_at = excluded.updated_at`)
			.bind(
				"FTC",
				season,
				snapshotCode,
				JSON.stringify(rankings.map(({ teamNumber, rank }) => ({ teamNumber, rank }))),
				updatedAt,
			)
			.run();

		return json({
			activeEvent,
			view,
			leagueName: "Winterberry",
			season,
			leaderboard: {
				rankings: rankings.map((team) => ({
					...team,
					name: team.name || eventTeams.get(team.teamNumber)?.name || "",
					logoUrl: team.logoUrl || eventTeams.get(team.teamNumber)?.logoUrl || null,
					averageAuto: teamAverages.get(team.teamNumber)?.averageAuto ?? null,
					averageTeleop: teamAverages.get(team.teamNumber)?.averageTeleop ?? null,
				})),
				movers,
				previousSnapshotAt: previousSnapshot?.updatedAt || null,
				updatedAt,
				warning: [
					teamNamesWarning || (view === "event" && rankings.some((team) => !team.name && !eventTeams.get(team.teamNumber)?.name))
						? "Some team names are unavailable; showing team numbers."
						: "",
					averagesWarning ? "Auto and teleop averages are unavailable because some FIRST match data could not be loaded." : "",
				].filter(Boolean).join(" ") || null,
			},
		});
	} catch (error) {
		console.error(JSON.stringify({
			message: "Could not load FTC league leaderboard",
			error: error instanceof Error ? error.message : String(error),
		}));
		return json({ error: "Could not load or save the league leaderboard. Please try again." }, 500);
	}
}
