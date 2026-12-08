import { useAuth } from "@clerk/react-router";
import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "react-router";
import type { Route } from "./+types/event-detail";
import { Protected } from "../protected";
import { TopNavigation } from "../components/top-navigation";
import { trackRecentPage } from "../recent-pages.client";
import { AutoPathField, type AutoPath } from "../components/auto-path-field";
import { noteAttributionColor, type AttributedNoteDocument } from "../note-attribution";
import field2026Image from "./Biobuzzfield.png";
import field2025Image from "./FTC2025field.png";

type League = "FTC" | "FRC";
type EventTeam = { number: string; name: string; manual: boolean };
type MatchPhase = "Auto" | "TeleOp" | "Endgame";
type MatchNote = { id: string; value: string; displayName: string; canDelete: boolean };
type MatchScoutingRecord = {
	teamNumber: string;
	flower: number | null;
	pollen: number | null;
	nectar: number | null;
	autoPollen: number | null;
	autoNectar: number | null;
	teleopPollen: number | null;
	teleopNectar: number | null;
	autoLeft: boolean | null;
	autoParked: boolean | null;
	endgameParked: boolean | null;
	allianceTips?: number | null;
	allianceAutoPoints?: number | null;
	autoAllianceTips?: number | null;
	teleopAllianceTips?: number | null;
	additionalNotes: string;
	updatedBy: string;
	updatedAt: string;
};
type MatchScoutingDraft = {
	flower: string;
	pollen: string;
	nectar: string;
	additionalNotes: string;
};
type RobotScoutingDraft = {
	autoPollen: number;
	autoNectar: number;
	teleopPollen: number;
	teleopNectar: number;
	autoLeft: boolean;
	autoParked: boolean;
	endgameParked: boolean;
};
type ScoutingLock = { displayName: string; mode: "blue" | "red" | "both"; isMine: boolean };
type MatchScoutingLocks = Partial<Record<"blue" | "red", ScoutingLock | null>>;
type MatchAllianceScouting = {
	alliance: "red" | "blue";
	allianceTips: number | null;
	allianceAutoPoints: number | null;
	updatedBy: string;
	updatedAt: string;
};
type MatchScoutingUpdate = {
	teamNumber: string;
	flower: string;
	pollen: string;
	nectar: string;
	additionalNotes: string;
};
type MatchAllianceScoutingUpdate = {
	alliance: "red" | "blue";
	allianceTips: string;
	allianceAutoPoints: string;
};
type MatchAllianceScoutingDraft = { allianceTips: string; allianceAutoPoints: string };
type EventAuto = { id: string; name: string; alliance: "red" | "blue"; score: number | null; path: AutoPath };
type PitRobot = {
	id: string;
	name: string;
	description: string;
	imageUrls: { id: string; url: string }[];
	startMonth: string;
	endMonth: string | null;
	scoringCapabilities: Record<string, unknown>;
	autos: EventAuto[];
	updatedAt: string | null;
	updatedBy: string | null;
};
type PitRobotCapabilities = {
	flower: boolean;
	flowerActions: ("Take from" | "Input into")[];
	hive: boolean;
	hivePosition: "Underhand" | "Overhand" | null;
	hiveShooterType: "Fixed" | "Dynamic" | null;
};
type PitRobotEditDraft = {
	robotId: string | null;
	name: string;
	description: string;
	startMonth: string;
	endMonth: string;
	imageUrls: { id: string; url: string }[];
	scoringCapabilities: PitRobotCapabilities;
};
type MatchAutoSelection = {
	teamNumber: string;
	robotId: string;
	autoId: string;
	autoName: string;
	path: AutoPath;
	displayName: string;
};
type MatchAutoDraft = { teamNumber: string; type: "new" | "existing"; autoId: string; path: AutoPath };
const EMPTY_AUTO_PATH: AutoPath = { points: [], controls: [] };
type EventMatch = {
	matchKey: string;
	qualificationNumber: number;
	teams: string[];
	redTeams: string[];
	blueTeams: string[];
	scheduledTime: string | null;
	redScore: number | null;
	blueScore: number | null;
	completed: boolean;
	notes: Partial<Record<MatchPhase, MatchNote[]>>;
	scouting: MatchScoutingRecord[];
	scoutingLocks: MatchScoutingLocks;
	allianceScouting: MatchAllianceScouting[];
	autoPath: { path: AutoPath; displayName: string } | null;
	autoSelections: MatchAutoSelection[];
};
type EventData = {
	canAddNotes: boolean;
	league: League;
	season: string;
	eventCode: string;
	event: { name: string; startDate: string | null; endDate: string | null; city: string; state: string; country: string; region: string; custom: boolean };
	teams: EventTeam[];
	activeRobots: Record<string, { id: string; name: string; autos: EventAuto[] }>;
	pitRobots: Record<string, PitRobot[]>;
	pitScouting: Record<string, { scouted: boolean; updatedBy: string | null; updatedAt: string | null }>;
	organizationTeamNumbers: string[];
	isActiveEvent: boolean;
	matches: EventMatch[];
	notes: Record<string, AttributedNoteDocument & { updatedBy: string; updatedByAccountName: string; updatedAt: string }>;
	photosUrl: string;
	warning: string | null;
};
type NoteCategory = "Matches" | "Playoffs" | "Notes";
const categories: NoteCategory[] = ["Matches", "Playoffs", "Notes"];
const matchPhases: MatchPhase[] = ["Auto", "TeleOp", "Endgame"];

async function readResponse<T>(response: Response): Promise<T> {
	const text = await response.text();
	try {
		return JSON.parse(text) as T;
	} catch {
		throw new Error(text || `Request failed (${response.status}).`);
	}
}

function displayDate(start: string | null, end: string | null) {
	if (!start) return "Date unavailable";
	const format = (value: string) => {
		const date = new Date(`${value.slice(0, 10)}T00:00:00`);
		return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
	};
	return end && end !== start ? `${format(start)} – ${format(end)}` : format(start);
}

function searchTeamUrl(league: League, season: string, number: string) {
	const params = new URLSearchParams({ league, season, team: number });
	return `/home?${params}`;
}

function renderLinkedTeamNumbers(text: string, league: League, season: string) {
	return text.split(/(\b\d{4,5}\b)/g).map((part, index) => /^\d{4,5}$/.test(part)
		? <a className="event-note-team-link" key={`${part}-${index}`} href={searchTeamUrl(league, season, part)}>{part}</a>
		: part);
}

function matchTimeLabel(value: string | null) {
	if (!value) return "Time TBD";
	const time = new Date(value);
	return Number.isNaN(time.getTime()) ? value : time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function initialAutoDraft(match: EventMatch): MatchAutoDraft {
	const selected = match.autoSelections[0];
	return {
		teamNumber: selected?.teamNumber || "",
		type: selected ? "existing" : "new",
		autoId: selected?.autoId || "",
		path: selected?.path || EMPTY_AUTO_PATH,
	};
}

function scoutingDraftKey(matchKey: string, teamNumber: string) {
	return `${matchKey}:${teamNumber}`;
}

function scoutingDraftForTeam(match: EventMatch, teamNumber: string): MatchScoutingDraft {
	const record = match.scouting.find((entry) => entry.teamNumber === teamNumber);
	return {
		flower: record?.flower === null || record?.flower === undefined ? "" : String(record.flower),
		pollen: record?.pollen === null || record?.pollen === undefined ? "" : String(record.pollen),
		nectar: record?.nectar === null || record?.nectar === undefined ? "" : String(record.nectar),
		additionalNotes: record?.additionalNotes || "",
	};
}

function robotScoutingDraftForTeam(match: EventMatch, teamNumber: string): RobotScoutingDraft {
	const record = match.scouting.find((entry) => entry.teamNumber === teamNumber);
	return {
		autoPollen: record?.autoPollen ?? 0,
		autoNectar: record?.autoNectar ?? 0,
		teleopPollen: record?.teleopPollen ?? 0,
		teleopNectar: record?.teleopNectar ?? 0,
		autoLeft: record?.autoLeft ?? false,
		autoParked: record?.autoParked ?? false,
		endgameParked: record?.endgameParked ?? false,
	};
}

function pitRobotEditDraft(robot?: PitRobot): PitRobotEditDraft {
	const capabilities = robot?.scoringCapabilities || {};
	return {
		robotId: robot?.id || null,
		name: robot?.name || "",
		description: robot?.description || "",
		startMonth: robot?.startMonth || "",
		endMonth: robot?.endMonth || "",
		imageUrls: robot?.imageUrls.map(({ id, url }) => ({ id, url })) || [],
		scoringCapabilities: {
			flower: capabilities.flower === true,
			flowerActions: Array.isArray(capabilities.flowerActions)
				? capabilities.flowerActions.filter((action): action is "Take from" | "Input into" => action === "Take from" || action === "Input into")
				: [],
			hive: capabilities.hive === true,
			hivePosition: capabilities.hivePosition === "Underhand" || capabilities.hivePosition === "Overhand" ? capabilities.hivePosition : null,
			hiveShooterType: capabilities.hiveShooterType === "Fixed" || capabilities.hiveShooterType === "Dynamic" ? capabilities.hiveShooterType : null,
		},
	};
}

function allianceScoutingDraftFor(match: EventMatch, alliance: "red" | "blue"): MatchAllianceScoutingDraft {
	const record = match.allianceScouting.find((entry) => entry.alliance === alliance);
	const legacy = match.scouting.find((entry) =>
		(alliance === "red" ? match.redTeams : match.blueTeams).includes(entry.teamNumber),
	);
	const legacyTips = legacy?.allianceTips ?? null;
	const legacyAutoPoints = legacy?.allianceAutoPoints ?? null;
	return {
		allianceTips: record?.allianceTips !== undefined && record.allianceTips !== null
			? String(record.allianceTips)
			: legacyTips === null ? "" : String(legacyTips),
		allianceAutoPoints: record?.allianceAutoPoints !== undefined && record.allianceAutoPoints !== null
			? String(record.allianceAutoPoints)
			: legacyAutoPoints === null ? "" : String(legacyAutoPoints),
	};
}

function hasMatchScoutingChanged(draft: MatchScoutingDraft, match: EventMatch, teamNumber: string) {
	const saved = scoutingDraftForTeam(match, teamNumber);
	return draft.flower !== saved.flower || draft.pollen !== saved.pollen || draft.nectar !== saved.nectar ||
		draft.additionalNotes !== saved.additionalNotes;
}

function hasAllianceScoutingChanged(draft: MatchAllianceScoutingDraft, match: EventMatch, alliance: "red" | "blue") {
	const saved = allianceScoutingDraftFor(match, alliance);
	return draft.allianceTips !== saved.allianceTips || draft.allianceAutoPoints !== saved.allianceAutoPoints;
}

export function meta({}: Route.MetaArgs) {
	return [{ title: "Event | Scout 5837" }, { name: "description", content: "Event details, team roster, and scouting notes." }];
}

export default function EventDetailPage() {
	const { getToken } = useAuth();
	const params = useParams();
	const location = useLocation();
	const league = params.league?.toUpperCase() === "FRC" ? "FRC" : "FTC";
	const season = params.season || "";
	const eventCode = params.eventCode || "";
	const [eventData, setEventData] = useState<EventData | null>(null);
	const [goingToScout, setGoingToScout] = useState<boolean | null>(null);
	const [attendanceError, setAttendanceError] = useState("");
	const [savingAttendance, setSavingAttendance] = useState(false);
	const [category, setCategory] = useState<NoteCategory>("Matches");
	const [draft, setDraft] = useState("");
	const [isEditingEventNote, setIsEditingEventNote] = useState(false);
	const [teamNumber, setTeamNumber] = useState("");
	const [teamName, setTeamName] = useState("");
	const [matchNoteDrafts, setMatchNoteDrafts] = useState<Record<string, string>>({});
	const [matchScoutingDrafts, setMatchScoutingDrafts] = useState<Record<string, MatchScoutingDraft>>({});
	const [matchAllianceScoutingDrafts, setMatchAllianceScoutingDrafts] = useState<Record<string, MatchAllianceScoutingDraft>>({});
	const [robotScoutingDrafts, setRobotScoutingDrafts] = useState<Record<string, RobotScoutingDraft>>({});
	const [allianceTipDrafts, setAllianceTipDrafts] = useState<Record<string, { auto: number; teleop: number }>>({});
	const [savingAlliances, setSavingAlliances] = useState<Record<string, boolean>>({});
	const [finishingScouting, setFinishingScouting] = useState(false);
	const [scoutingMatchKey, setScoutingMatchKey] = useState<string | null>(null);
	const [scoutingPendingMatchKey, setScoutingPendingMatchKey] = useState<string | null>(null);
	const [scoutingAllianceMode, setScoutingAllianceMode] = useState<"blue" | "red" | "both">("both");
	const [matchScoutingError, setMatchScoutingError] = useState("");
	const [activeTab, setActiveTab] = useState<"overview" | "pit" | "match">(() => {
		const tab = new URLSearchParams(location.search).get("tab");
		return tab === "pit" || tab === "match" ? tab : "overview";
	});
	const [selectedPitTeam, setSelectedPitTeam] = useState<string | null>(null);
	const [pitRobotEdit, setPitRobotEdit] = useState<PitRobotEditDraft | null>(null);
	const [pitRobotSaving, setPitRobotSaving] = useState(false);
	const [pitRobotError, setPitRobotError] = useState("");
	const [pitPresenceError, setPitPresenceError] = useState("");
	const [activePitScouts, setActivePitScouts] = useState<Record<string, string[]>>({});
	const [matchAutoDrafts, setMatchAutoDrafts] = useState<Record<string, MatchAutoDraft>>({});
	const [editingMatchKey, setEditingMatchKey] = useState<string | null>(null);
	const [error, setError] = useState("");
	const [noteConflict, setNoteConflict] = useState(false);
	const [teamHighlightError, setTeamHighlightError] = useState("");
	const [highlightedTeamNumbers, setHighlightedTeamNumbers] = useState<string[]>([]);
	const [showAllMatches, setShowAllMatches] = useState(false);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [isMobile, setIsMobile] = useState(false);
	const query = new URLSearchParams(location.search);
	const selectedMatchKey = query.get("match") || "";
	const lastScrolledMatchKey = useRef("");
	const requestedReturn = query.get("returnTo") || "";
	const returnTo = requestedReturn.startsWith("/home") || requestedReturn.startsWith("/events") ? requestedReturn : "/events";

	useEffect(() => {
		const tab = new URLSearchParams(location.search).get("tab");
		setActiveTab(tab === "pit" || tab === "match" ? tab : "overview");
	}, [location.search]);

	useEffect(() => {
		if (activeTab !== "match") {
			setScoutingPendingMatchKey(null);
			if (scoutingMatchKey) void closeScoutingMatch();
		}
	}, [activeTab, scoutingMatchKey]);

	useEffect(() => {
		if (activeTab !== "pit") return;
		let cancelled = false;
		const refresh = async () => {
			try {
				const token = await getToken();
				const response = await fetch(`/api/events/${league}/${encodeURIComponent(season)}/${encodeURIComponent(eventCode)}`, {
					method: "PUT",
					headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
					body: JSON.stringify({ action: "pit-scouting-presence" }),
				});
				const data = await readResponse<{ scouts?: { teamNumber: string; displayName: string }[]; error?: string }>(response);
				if (!response.ok || !data.scouts) throw new Error(data.error || "Could not refresh pit scouting activity.");
				if (!cancelled) {
					setPitPresenceError("");
					setActivePitScouts(Object.fromEntries(data.scouts.reduce((entries, scout) => {
						const names = entries.get(scout.teamNumber) || [];
						names.push(scout.displayName);
						entries.set(scout.teamNumber, names);
						return entries;
					}, new Map<string, string[]>())));
				}
			} catch (refreshError) {
				if (!cancelled) setPitPresenceError(refreshError instanceof Error ? refreshError.message : "Could not refresh pit scouting activity.");
			}
		};
		void refresh();
		const interval = window.setInterval(() => void refresh(), 5000);
		return () => {
			cancelled = true;
			window.clearInterval(interval);
		};
	}, [activeTab, getToken, league, season, eventCode]);

	useEffect(() => {
		if (activeTab !== "pit" || !selectedPitTeam || !pitRobotEdit) return;
		let cancelled = false;
		let claimed = false;
		const send = async (action: "claim-pit-scouting" | "renew-pit-scouting" | "release-pit-scouting") => {
			const token = await getToken();
			const response = await fetch(`/api/events/${league}/${encodeURIComponent(season)}/${encodeURIComponent(eventCode)}`, {
				method: "PUT",
				headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
				body: JSON.stringify({ action, teamNumber: selectedPitTeam }),
			});
			const data = await readResponse<{ scouts?: { teamNumber: string; displayName: string }[]; error?: string }>(response);
			if (!response.ok || !data.scouts) throw new Error(data.error || "Could not update pit scouting activity.");
			if (!cancelled) {
				setPitPresenceError("");
				setActivePitScouts(Object.fromEntries(data.scouts.reduce((entries, scout) => {
					const names = entries.get(scout.teamNumber) || [];
					names.push(scout.displayName);
					entries.set(scout.teamNumber, names);
					return entries;
				}, new Map<string, string[]>())));
			}
		};
		const release = () => {
			void send("release-pit-scouting").catch((releaseError) => {
				if (!cancelled) setPitPresenceError(releaseError instanceof Error ? releaseError.message : "Could not release pit scouting activity.");
			});
		};
		void send("claim-pit-scouting").then(() => {
			claimed = true;
			if (cancelled) release();
		}).catch((claimError) => {
			if (!cancelled) setPitPresenceError(claimError instanceof Error ? claimError.message : "Could not start pit scouting activity.");
		});
		const interval = window.setInterval(() => {
			void send("renew-pit-scouting").catch((renewError) => {
				if (!cancelled) setPitPresenceError(renewError instanceof Error ? renewError.message : "Could not renew pit scouting activity.");
			});
		}, 10000);
		return () => {
			cancelled = true;
			window.clearInterval(interval);
			if (claimed) release();
		};
	}, [activeTab, selectedPitTeam, Boolean(pitRobotEdit), getToken, league, season, eventCode]);

	useEffect(() => {
		const mediaQuery = window.matchMedia("(max-width: 560px)");
		const updateLayout = () => setIsMobile(mediaQuery.matches);
		updateLayout();
		mediaQuery.addEventListener("change", updateLayout);
		return () => mediaQuery.removeEventListener("change", updateLayout);
	}, []);

	useEffect(() => {
		let cancelled = false;
		const refresh = async () => {
			try {
				const token = await getToken();
				const response = await fetch(`/api/events/${league}/${encodeURIComponent(season)}/${encodeURIComponent(eventCode)}`, {
					method: "PUT",
					headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
					body: JSON.stringify({ action: "match-scouting-locks" }),
				});
				const data = await readResponse<{ locks?: { matchKey: string; red: MatchScoutingLocks["red"]; blue: MatchScoutingLocks["blue"] }[]; error?: string }>(response);
				if (!response.ok || !data.locks) throw new Error(data.error || "Could not refresh match scouting availability.");
				if (!cancelled) setEventData((current) => current ? {
					...current,
					matches: current.matches.map((match) => ({
						...match,
						scoutingLocks: data.locks?.find((lock) => lock.matchKey === match.matchKey) || { red: null, blue: null },
					})),
				} : current);
			} catch (refreshError) {
				if (!cancelled) setMatchScoutingError(refreshError instanceof Error ? refreshError.message : "Could not refresh match scouting availability.");
			}
		};
		void refresh();
		const interval = window.setInterval(() => void refresh(), 5000);
		return () => {
			cancelled = true;
			window.clearInterval(interval);
		};
	}, [getToken, league, season, eventCode]);

	useEffect(() => {
		if (!scoutingMatchKey) return;
		let cancelled = false;
		const renew = async () => {
			try {
				const token = await getToken();
				const response = await fetch(`/api/events/${league}/${encodeURIComponent(season)}/${encodeURIComponent(eventCode)}`, {
					method: "PUT",
					headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
					body: JSON.stringify({ action: "renew-match-scouting", matchKey: scoutingMatchKey }),
				});
				const data = await readResponse<{ locks?: { matchKey: string; red: MatchScoutingLocks["red"]; blue: MatchScoutingLocks["blue"] }[]; error?: string }>(response);
				if (!response.ok || !data.locks) throw new Error(data.error || "Your scouting lock expired.");
				if (!cancelled) setEventData((current) => current ? {
					...current,
					matches: current.matches.map((match) => ({
						...match,
						scoutingLocks: data.locks?.find((lock) => lock.matchKey === match.matchKey) || { red: null, blue: null },
					})),
				} : current);
			} catch (renewError) {
				if (!cancelled) {
					setMatchScoutingError(renewError instanceof Error ? renewError.message : "Your scouting lock expired.");
					setScoutingMatchKey(null);
				}
			}
		};
		const interval = window.setInterval(() => void renew(), 10000);
		return () => {
			cancelled = true;
			window.clearInterval(interval);
		};
	}, [getToken, league, season, eventCode, scoutingMatchKey]);

	useEffect(() => {
		let cancelled = false;
		async function load() {
			setLoading(true);
			setEventData(null);
			setError("");
			setGoingToScout(null);
			setAttendanceError("");
			setTeamHighlightError("");
			setHighlightedTeamNumbers([]);
			setShowAllMatches(false);
			try {
				const token = await getToken();
				const response = await fetch(`/api/events/${league}/${encodeURIComponent(season)}/${encodeURIComponent(eventCode)}`, {
					headers: token ? { Authorization: `Bearer ${token}` } : undefined,
				});
				const data = await readResponse<EventData | { error?: string }>(response);
				if (!response.ok) throw new Error("error" in data ? data.error || "Could not load event." : "Could not load event.");
				if (!cancelled) {
					const loaded = data as EventData;
					setEventData(loaded);
					setDraft(loaded.notes[category]?.content || "");
					setMatchAutoDrafts(Object.fromEntries(loaded.matches.map((match) => [match.matchKey, initialAutoDraft(match)])));
					setMatchScoutingDrafts(Object.fromEntries(loaded.matches.flatMap((match) => match.teams.map((team) => [
						scoutingDraftKey(match.matchKey, team),
						scoutingDraftForTeam(match, team),
					]))));
					setRobotScoutingDrafts(Object.fromEntries(loaded.matches.flatMap((match) => match.teams.map((team) => [
						scoutingDraftKey(match.matchKey, team),
						robotScoutingDraftForTeam(match, team),
					]))));
					setMatchAllianceScoutingDrafts(Object.fromEntries(loaded.matches.flatMap((match) => (["red", "blue"] as const).map((alliance) => [
						`${match.matchKey}:${alliance}`,
						allianceScoutingDraftFor(match, alliance),
					]))));
				}
				try {
					const attendanceResponse = await fetch("/api/my-events", {
						headers: token ? { Authorization: `Bearer ${token}` } : undefined,
					});
					const attendanceData = await readResponse<{
						events?: { league: League; season: string; eventCode: string }[];
						error?: string;
					}>(attendanceResponse);
					if (!attendanceResponse.ok || !attendanceData.events) {
						throw new Error(attendanceData.error || "Could not load your scouting events.");
					}
					if (!cancelled) setGoingToScout(attendanceData.events.some((event) =>
						event.league === league && event.season === season && event.eventCode === eventCode
					));
				} catch (attendanceLoadError) {
					if (!cancelled) setAttendanceError(attendanceLoadError instanceof Error
						? attendanceLoadError.message
						: "Could not load your scouting events.");
				}
				try {
					const settingsResponse = await fetch("/api/settings?scope=personal", {
						headers: token ? { Authorization: ["Bearer", token].join(" ") } : undefined,
					});
					const settingsData = await readResponse<{
						personal?: { ftcTeamNumber?: number; teamPreset?: string };
						error?: string;
					}>(settingsResponse);
					if (!settingsResponse.ok || !settingsData.personal) {
						throw new Error(settingsData.error || "Could not load your account team settings.");
					}
					if (!cancelled) {
						const personal = settingsData.personal;
						setHighlightedTeamNumbers(league === "FRC"
							? ["5837"]
							: personal.teamPreset === "SLB"
								? ["7247", "5445"]
								: typeof personal.ftcTeamNumber === "number"
									? [String(personal.ftcTeamNumber)]
									: []);
					}
				} catch (settingsError) {
					if (!cancelled) {
						setTeamHighlightError(settingsError instanceof Error
							? `Your team matches could not be highlighted: ${settingsError.message}`
							: "Your team matches could not be highlighted.");
					}
				}
			} catch (loadError) {
				if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Could not load event.");
			} finally {
				if (!cancelled) setLoading(false);
			}
		}
		void load();
		return () => { cancelled = true; };
	}, [getToken, league, season, eventCode]);

	async function toggleScoutingAttendance() {
		if (goingToScout === null) return;
		setSavingAttendance(true);
		setAttendanceError("");
		try {
			const token = await getToken();
			const response = await fetch("/api/my-events", {
				method: "POST",
				headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
				body: JSON.stringify({ league, season, eventCode, going: !goingToScout }),
			});
			const data = await readResponse<{ going?: boolean; error?: string }>(response);
			if (!response.ok || typeof data.going !== "boolean") {
				throw new Error(data.error || "Could not update your scouting event.");
			}
			setGoingToScout(data.going);
		} catch (attendanceSaveError) {
			setAttendanceError(attendanceSaveError instanceof Error
				? attendanceSaveError.message
				: "Could not update your scouting event.");
		} finally {
			setSavingAttendance(false);
		}
	}

	useEffect(() => {
		setDraft(eventData?.notes[category]?.content || "");
		setNoteConflict(false);
		setIsEditingEventNote(false);
	}, [category]);

	useEffect(() => {
		if (!eventData) return;
		const selectedMatch = eventData.matches.find((match) => match.matchKey === selectedMatchKey);
		trackRecentPage(
			`${location.pathname}${location.search}`,
			eventData.event.name,
			`${league} ${season} · ${eventCode}${selectedMatch ? ` · Qualification ${selectedMatch.qualificationNumber}` : ""}`,
		);
	}, [eventData, eventCode, league, location.pathname, location.search, season, selectedMatchKey]);

	useEffect(() => {
		if (!eventData || !selectedMatchKey || lastScrolledMatchKey.current === selectedMatchKey) return;
		const match = eventData.matches.find((item) => item.matchKey === selectedMatchKey);
		if (!match) return;
		lastScrolledMatchKey.current = selectedMatchKey;
		document.getElementById(`qualification-${selectedMatchKey}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
	}, [eventData, selectedMatchKey]);

	async function save(action: Record<string, unknown>) {
		setSaving(true);
		setError("");
		try {
			const token = await getToken();
			const response = await fetch(`/api/events/${league}/${encodeURIComponent(season)}/${encodeURIComponent(eventCode)}`, {
				method: "PUT",
				headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
				body: JSON.stringify(action),
			});
			const data = await readResponse<Record<string, unknown> & { error?: string }>(response);
			if (!response.ok) {
				if (action.action === "note" && response.status === 409 && eventData && typeof action.category === "string" && data.currentNote) {
					setEventData({ ...eventData, notes: { ...eventData.notes, [action.category]: data.currentNote as EventData["notes"][string] } });
					setNoteConflict(true);
				}
				throw new Error(data.error || "Could not save event changes.");
			}
			if (action.action === "note" && eventData && typeof data.category === "string") {
				const note = data.note as EventData["notes"][string];
				setEventData({ ...eventData, notes: { ...eventData.notes, [data.category]: note } });
				setDraft(note.content);
				setNoteConflict(false);
				setIsEditingEventNote(false);
			} else if (action.action === "match-note" && eventData && typeof data.matchKey === "string" && typeof data.phase === "string") {
				const note = data.note as MatchNote;
				setEventData({
					...eventData,
					matches: eventData.matches.map((match) => match.matchKey === data.matchKey
						? { ...match, notes: { ...match.notes, [data.phase as MatchPhase]: [...(match.notes[data.phase as MatchPhase] || []), note] } }
						: match),
				});
				setMatchNoteDrafts((drafts) => ({ ...drafts, [`${data.matchKey}-${data.phase}`]: "" }));
			} else if (action.action === "delete-match-note" && eventData && typeof data.noteId === "string") {
				setEventData({
					...eventData,
					matches: eventData.matches.map((match) => ({
						...match,
						notes: Object.fromEntries(Object.entries(match.notes).map(([phase, notes]) => [
							phase,
							notes?.filter((note) => note.id !== data.noteId) || [],
						])) as EventMatch["notes"],
					})),
				});
			} else if (action.action === "match-score-scouting" && eventData && typeof data.matchKey === "string" && data.record) {
				const matchKey = data.matchKey;
				const record = data.record as MatchScoutingRecord;
				const match = eventData.matches.find((item) => item.matchKey === matchKey);
				if (!match) throw new Error("The qualification could not be found after saving scouting.");
				setEventData({
					...eventData,
					matches: eventData.matches.map((item) => item.matchKey === matchKey
						? { ...item, scouting: [...item.scouting.filter((entry) => entry.teamNumber !== record.teamNumber), record] }
						: item),
				});
				setMatchScoutingDrafts((drafts) => ({
					...drafts,
					[scoutingDraftKey(matchKey, record.teamNumber)]: scoutingDraftForTeam(
						{ ...match, scouting: [...match.scouting.filter((entry) => entry.teamNumber !== record.teamNumber), record] },
						record.teamNumber,
					),
				}));
			} else if (action.action === "match-scouting-fields" && eventData && typeof data.matchKey === "string") {
				const matchKey = data.matchKey;
				const records = data.records as MatchScoutingRecord[];
				const allianceRecords = data.allianceRecords as MatchAllianceScouting[];
				const match = eventData.matches.find((item) => item.matchKey === matchKey);
				if (!match) throw new Error("The qualification could not be found after saving scouting.");
				const updatedMatch = {
					...match,
					scouting: [
						...match.scouting.filter((entry) => !records.some((record) => record.teamNumber === entry.teamNumber)),
						...records,
					],
					allianceScouting: [
						...match.allianceScouting.filter((entry) => !allianceRecords.some((record) => record.alliance === entry.alliance)),
						...allianceRecords,
					],
				};
				setEventData({
					...eventData,
					matches: eventData.matches.map((item) => item.matchKey === matchKey ? updatedMatch : item),
				});
				setMatchScoutingDrafts((drafts) => ({
					...drafts,
					...Object.fromEntries(records.map((record) => [
						scoutingDraftKey(matchKey, record.teamNumber),
						scoutingDraftForTeam(updatedMatch, record.teamNumber),
					])),
				}));
				setMatchAllianceScoutingDrafts((drafts) => ({
					...drafts,
					...Object.fromEntries(allianceRecords.map((record) => [
						`${matchKey}:${record.alliance}`,
						{
							allianceTips: record.allianceTips === null ? "" : String(record.allianceTips),
							allianceAutoPoints: record.allianceAutoPoints === null ? "" : String(record.allianceAutoPoints),
						},
					])),
				}));
			} else if (action.action === "match-alliance-scouting" && eventData && typeof data.matchKey === "string" && data.record) {
				const matchKey = data.matchKey;
				const record = data.record as MatchAllianceScouting;
				setEventData({
					...eventData,
					matches: eventData.matches.map((match) => match.matchKey === matchKey
						? { ...match, allianceScouting: [...match.allianceScouting.filter((entry) => entry.alliance !== record.alliance), record] }
						: match),
				});
				setMatchAllianceScoutingDrafts((drafts) => ({
					...drafts,
					[`${matchKey}:${record.alliance}`]: {
						allianceTips: record.allianceTips === null ? "" : String(record.allianceTips),
						allianceAutoPoints: record.allianceAutoPoints === null ? "" : String(record.allianceAutoPoints),
					},
				}));
			} else if (action.action === "photos" && eventData && typeof data.photosUrl === "string") {
				setEventData({ ...eventData, photosUrl: data.photosUrl });
			} else if (eventData) {
				await reloadEvent();
			}
		} catch (saveError) {
			setError(saveError instanceof Error ? saveError.message : "Could not save event changes.");
			throw saveError;
		} finally {
			setSaving(false);
		}
	}

	async function reloadEvent() {
		const token = await getToken();
		const response = await fetch(`/api/events/${league}/${encodeURIComponent(season)}/${encodeURIComponent(eventCode)}`, {
			headers: token ? { Authorization: `Bearer ${token}` } : undefined,
		});
		const data = await readResponse<EventData | { error?: string }>(response);
		if (!response.ok) throw new Error("error" in data ? data.error || "Could not reload event." : "Could not reload event.");
		const loaded = data as EventData;
		setEventData(loaded);
		setMatchAutoDrafts(Object.fromEntries(loaded.matches.map((match) => [match.matchKey, initialAutoDraft(match)])));
		setMatchScoutingDrafts(Object.fromEntries(loaded.matches.flatMap((match) => match.teams.map((team) => [
			scoutingDraftKey(match.matchKey, team),
			scoutingDraftForTeam(match, team),
		]))));
		setMatchAllianceScoutingDrafts(Object.fromEntries(loaded.matches.flatMap((match) => (["red", "blue"] as const).map((alliance) => [
			`${match.matchKey}:${alliance}`,
			allianceScoutingDraftFor(match, alliance),
		]))));
	}

	async function editPhotosLink() {
		const value = window.prompt("Enter the link to the event photos:", eventData?.photosUrl || "");
		if (value === null) return;
		try {
			await save({ action: "photos", photosUrl: value.trim() });
		} catch {
			// The error is displayed by the page-level alert.
		}
	}

	async function addTeam(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		try {
			await save({ action: "add-team", teamNumber, teamName });
			setTeamNumber("");
			setTeamName("");
		} catch {
			// Keep the form values available for correction and retry.
		}
	}

	async function removeTeam(number: string) {
		try {
			await save({ action: "remove-team", teamNumber: number });
		} catch {
			// The visible roster remains unchanged when the request fails.
		}
	}

	const displayedMatches = (eventData?.matches || []).filter((match) =>
		showAllMatches || match.matchKey === selectedMatchKey || match.teams.some((number) => highlightedTeamNumbers.includes(number))
	);

	function startPitRobotEdit(robot?: PitRobot) {
		setPitRobotEdit(pitRobotEditDraft(robot));
		setPitRobotError("");
	}

	function applyScoutingLocks(locks: { matchKey: string; red: MatchScoutingLocks["red"]; blue: MatchScoutingLocks["blue"] }[]) {
		setEventData((current) => current ? {
			...current,
			matches: current.matches.map((match) => ({
				...match,
				scoutingLocks: locks.find((lock) => lock.matchKey === match.matchKey) || { red: null, blue: null },
			})),
		} : current);
	}

	async function startScoutingMatch(match: EventMatch, mode: "red" | "blue" | "both") {
		setMatchScoutingError("");
		try {
			const token = await getToken();
			const response = await fetch(`/api/events/${league}/${encodeURIComponent(season)}/${encodeURIComponent(eventCode)}`, {
				method: "PUT",
				headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
				body: JSON.stringify({ action: "claim-match-scouting", matchKey: match.matchKey, mode }),
			});
			const data = await readResponse<{ locks?: { matchKey: string; red: MatchScoutingLocks["red"]; blue: MatchScoutingLocks["blue"] }[]; error?: string }>(response);
			if (!response.ok || !data.locks) throw new Error(data.error || "Could not start match scouting.");
			applyScoutingLocks(data.locks);
			setScoutingAllianceMode(mode);
			setScoutingPendingMatchKey(null);
			setScoutingMatchKey(match.matchKey);
		} catch (claimError) {
			setMatchScoutingError(claimError instanceof Error ? claimError.message : "Could not start match scouting.");
		}
	}

	async function closeScoutingMatch() {
		if (!scoutingMatchKey) return;
		const matchKey = scoutingMatchKey;
		setScoutingMatchKey(null);
		setMatchScoutingError("");
		try {
			const token = await getToken();
			const response = await fetch(`/api/events/${league}/${encodeURIComponent(season)}/${encodeURIComponent(eventCode)}`, {
				method: "PUT",
				headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
				body: JSON.stringify({ action: "release-match-scouting", matchKey }),
			});
			const data = await readResponse<{ locks?: { matchKey: string; red: MatchScoutingLocks["red"]; blue: MatchScoutingLocks["blue"] }[]; error?: string }>(response);
			if (!response.ok || !data.locks) throw new Error(data.error || "Could not release the scouting lock.");
			applyScoutingLocks(data.locks);
		} catch (releaseError) {
			setMatchScoutingError(releaseError instanceof Error ? releaseError.message : "Could not release the scouting lock. It will expire automatically.");
		}
	}

	async function savePitRobot(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!selectedPitTeam || !pitRobotEdit) return;
		setPitRobotSaving(true);
		setPitRobotError("");
		try {
			const token = await getToken();
			const response = await fetch(`/api/teams/${encodeURIComponent(selectedPitTeam)}?${new URLSearchParams({ league: league.toLowerCase(), season })}`, {
				method: "PUT",
				headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
				body: JSON.stringify({
					field: "robot",
					robotId: pitRobotEdit.robotId || undefined,
					robotName: pitRobotEdit.name,
					description: pitRobotEdit.description,
					imageUrls: pitRobotEdit.imageUrls,
					startMonth: pitRobotEdit.startMonth,
					endMonth: pitRobotEdit.endMonth,
					scoringCapabilities: pitRobotEdit.scoringCapabilities,
				}),
			});
			const data = await readResponse<{ robots?: PitRobot[]; error?: string }>(response);
			if (!response.ok || !data.robots) throw new Error(data.error || "Could not save robot profile.");
			const eventDayUpdates = data.robots
				.filter((robot) => robot.updatedAt && eventData?.event.startDate && eventData.event.endDate
					&& robot.updatedAt.slice(0, 10) >= eventData.event.startDate.slice(0, 10)
					&& robot.updatedAt.slice(0, 10) <= eventData.event.endDate.slice(0, 10))
				.sort((first, second) => (second.updatedAt || "").localeCompare(first.updatedAt || ""));
			setEventData((current) => current ? {
				...current,
				pitRobots: { ...current.pitRobots, [selectedPitTeam]: data.robots || [] },
				pitScouting: {
					...current.pitScouting,
					[selectedPitTeam]: {
						scouted: eventDayUpdates.length > 0,
						updatedBy: eventDayUpdates[0]?.updatedBy || null,
						updatedAt: eventDayUpdates[0]?.updatedAt || null,
					},
				},
			} : current);
			setPitRobotEdit(null);
		} catch (saveError) {
			setPitRobotError(saveError instanceof Error ? saveError.message : "Could not save robot profile.");
		} finally {
			setPitRobotSaving(false);
		}
	}

	async function saveAllianceRobots(match: EventMatch, alliance: "red" | "blue"): Promise<boolean> {
		const key = `${match.matchKey}:${alliance}`;
		const teamNumbers = alliance === "red" ? match.redTeams : match.blueTeams;
		const existingTips = match.scouting.find((record) => teamNumbers.includes(record.teamNumber));
		const allianceTips = allianceTipDrafts[key] || {
			auto: existingTips?.autoAllianceTips ?? 0,
			teleop: existingTips?.teleopAllianceTips ?? 0,
		};
		const robots = teamNumbers.map((team) => ({
			teamNumber: team,
			...(robotScoutingDrafts[scoutingDraftKey(match.matchKey, team)] || robotScoutingDraftForTeam(match, team)),
		}));
		setSavingAlliances((current) => ({ ...current, [key]: true }));
		setMatchScoutingError("");
		try {
			const token = await getToken();
			const response = await fetch(`/api/events/${league}/${encodeURIComponent(season)}/${encodeURIComponent(eventCode)}`, {
				method: "PUT",
				headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
				body: JSON.stringify({
					action: "alliance-robot-scouting", matchKey: match.matchKey, alliance, robots,
					autoAllianceTips: allianceTips.auto, teleopAllianceTips: allianceTips.teleop,
				}),
			});
			const data = await readResponse<{ records?: (RobotScoutingDraft & { teamNumber: string; autoAllianceTips: number; teleopAllianceTips: number; updatedBy: string; updatedAt: string })[]; error?: string }>(response);
			if (!response.ok || !data.records) throw new Error(data.error || "Could not save alliance robot scouting.");
			const savedRecords = data.records;
			setEventData((current) => current ? {
				...current,
				matches: current.matches.map((item) => item.matchKey === match.matchKey ? {
					...item,
					scouting: [
						...item.scouting.filter((entry) => !savedRecords.some((record) => record.teamNumber === entry.teamNumber)),
						...savedRecords.map((record) => {
							const previous = item.scouting.find((entry) => entry.teamNumber === record.teamNumber);
							return {
								teamNumber: record.teamNumber,
								flower: previous?.flower ?? null,
								pollen: previous?.pollen ?? null,
								nectar: previous?.nectar ?? null,
								autoPollen: record.autoPollen,
								autoNectar: record.autoNectar,
								teleopPollen: record.teleopPollen,
								teleopNectar: record.teleopNectar,
								autoLeft: record.autoLeft,
								autoParked: record.autoParked,
								endgameParked: record.endgameParked,
								allianceTips: previous?.allianceTips ?? null,
								allianceAutoPoints: previous?.allianceAutoPoints ?? null,
								autoAllianceTips: record.autoAllianceTips,
								teleopAllianceTips: record.teleopAllianceTips,
								additionalNotes: previous?.additionalNotes || "",
								updatedBy: record.updatedBy,
								updatedAt: record.updatedAt,
							};
						}),
					],
				} : item),
			} : current);
			setRobotScoutingDrafts((drafts) => ({
				...drafts,
				...Object.fromEntries(savedRecords.map((record) => [
					scoutingDraftKey(match.matchKey, record.teamNumber),
					{
						autoPollen: record.autoPollen,
						autoNectar: record.autoNectar,
						teleopPollen: record.teleopPollen,
						teleopNectar: record.teleopNectar,
						autoLeft: record.autoLeft,
						autoParked: record.autoParked,
						endgameParked: record.endgameParked,
					},
				])),
			}));
			return true;
		} catch (saveError) {
			setMatchScoutingError(saveError instanceof Error ? saveError.message : "Could not save alliance robot scouting.");
			return false;
		} finally {
			setSavingAlliances((current) => ({ ...current, [key]: false }));
		}
	}

	async function finishScoutingMatch(match: EventMatch) {
		if (finishingScouting) return;
		setFinishingScouting(true);
		const alliances = scoutingAllianceMode === "both"
			? ["blue", "red"] as const
			: [scoutingAllianceMode] as const;
		for (const alliance of alliances) {
			if (!await saveAllianceRobots(match, alliance)) {
				setFinishingScouting(false);
				return;
			}
		}
		await closeScoutingMatch();
		setFinishingScouting(false);
	}

	return (
		<Protected requireOrganization={false}>
			<main className="home-shell">
				<TopNavigation currentPage={activeTab !== "overview" ? "scouting" : undefined} />
				<div className="event-detail-page">
					<a className="event-back-link" href={returnTo}>← Back</a>
					{loading && <p className="event-page-status" aria-busy="true">Loading event...</p>}
					{error && <p className="lookup-error" role="alert">{error}</p>}
					{teamHighlightError && <p className="lookup-warning" role="status">{teamHighlightError}</p>}
					{eventData && <>
						<header className="event-detail-heading">
							<p className="section-kicker">{league} / {season} season {eventData.event.custom ? "· Custom event" : ""}</p>
							<h1>{eventData.event.name}</h1>
							<p>{displayDate(eventData.event.startDate, eventData.event.endDate)}</p>
							<p>{[eventData.event.city, eventData.event.state, eventData.event.country].filter(Boolean).join(", ") || eventData.event.region}</p>
							<button
								className="event-scouting-toggle"
								type="button"
								aria-pressed={goingToScout === true}
								disabled={goingToScout === null || savingAttendance}
								onClick={() => void toggleScoutingAttendance()}
							>
								{savingAttendance ? "Saving..." : goingToScout ? "You're scouting this event · Remove" : "＋ I'm going to scout this event"}
							</button>
							{eventData.canAddNotes && <button className={`event-active-toggle${eventData.isActiveEvent ? " is-active" : ""}`} type="button" disabled={saving}
								onClick={() => void save({ action: "set-active-event", eventName: eventData.event.name }).catch(() => undefined)}>
								{eventData.isActiveEvent ? "✓ Active scouting event" : "Set as active scouting event"}
							</button>}
							{attendanceError && <p className="lookup-error" role="alert">{attendanceError}</p>}
							{eventData.photosUrl ? <div className="event-photo-actions">
								<a className="event-photos-button" href={eventData.photosUrl} target="_blank" rel="noreferrer"><PhotoIcon /> Photos</a>
								{eventData.canAddNotes && <button className="event-photo-edit" type="button" onClick={() => void editPhotosLink()} aria-label="Edit photos link" title="Edit photos link"><PencilIcon /></button>}
							</div> : eventData.canAddNotes && <button className="event-add-photo-link" type="button" onClick={() => void editPhotosLink()}>＋ Add photos link</button>}
						</header>
						{eventData.warning && <p className="lookup-warning" role="status">{eventData.warning}</p>}
						<div className="event-workspace-tabs" role="tablist" aria-label="Event workspace">
							{([
								["overview", "Event overview"],
								["scouting", "Scouting"],
							] as const).map(([tab, label]) => {
								const selected = tab === "overview" ? activeTab === "overview" : activeTab !== "overview";
								return <button key={tab} type="button" role="tab" aria-selected={selected}
									className={selected ? "active" : ""}
									onClick={() => setActiveTab(tab === "overview" ? "overview" : activeTab === "pit" ? "pit" : "match")}>{label}</button>;
							})}
						</div>
						{activeTab !== "overview" && <div className="scouting-subtabs event-scouting-subtabs" role="tablist" aria-label="Scouting type">
							<button type="button" role="tab" aria-selected={activeTab === "match"} className={activeTab === "match" ? "active" : ""} onClick={() => setActiveTab("match")}>Match Scouting</button>
							<button type="button" role="tab" aria-selected={activeTab === "pit"} className={activeTab === "pit" ? "active" : ""} onClick={() => setActiveTab("pit")}>Pit Scouting</button>
						</div>}
						<div hidden={activeTab !== "overview"}>
						<div className="event-detail-grid">
							<section className="event-roster" aria-labelledby="event-roster-heading">
								<details className="event-mobile-disclosure" key={isMobile ? "mobile" : "desktop"} open={!isMobile}>
									<summary>
										<p className="section-kicker">Participating teams</p>
										<h2 id="event-roster-heading">Teams <span>{eventData.teams.length}</span></h2>
									</summary>
									<div className="event-roster-content">
										{eventData.event.custom && eventData.canAddNotes && <form className="manual-team-form" onSubmit={(event) => void addTeam(event)}>
											<input required inputMode="numeric" pattern="[0-9]*" maxLength={6} aria-label="Team number" placeholder={`${league} team number`} value={teamNumber} onChange={(event) => setTeamNumber(event.target.value)} />
											<input aria-label="Team name (optional)" maxLength={200} placeholder="Team name (optional)" value={teamName} onChange={(event) => setTeamName(event.target.value)} />
											<button type="submit" disabled={saving}>Import team</button>
										</form>}
										{eventData.teams.length ? <ul className="event-team-list">{eventData.teams.map((team) => <li key={team.number}>
											<span className="event-team-name"><strong>{league} {team.number}</strong>{team.name && <span>{team.name}</span>}{team.manual && <small>Manual</small>}</span>
											<span className="event-team-actions">
												<a className="event-team-search" href={searchTeamUrl(league, season, team.number)} target="_blank" rel="noreferrer" aria-label={`Search ${league} team ${team.number}`} title={`Search ${league} team ${team.number}`}><SearchIcon /></a>
												{team.manual && eventData.event.custom && eventData.canAddNotes && <button className="event-team-remove" type="button" onClick={() => void removeTeam(team.number)} aria-label={`Remove team ${team.number}`}>×</button>}
											</span>
										</li>)}</ul> : <p className="empty-event-results">No teams are listed for this event.</p>}
									</div>
								</details>
							</section>
							<section className="event-notes" aria-labelledby="event-notes-heading">
								<p className="section-kicker">Shared event notes</p>
								<h2 id="event-notes-heading">General event notes</h2>
								<div className="event-note-tabs" role="tablist" aria-label="Note category">
									{categories.map((item) => <button key={item} type="button" role="tab" aria-selected={category === item} className={category === item ? "active" : ""} onClick={() => setCategory(item)}>{item}</button>)}
								</div>
								<p className="event-note-contributor-hint">Shared notes are visible to members of your organization. Saved text is highlighted by contributor; hover over a highlight to see who added it.</p>
								{!eventData.canAddNotes && <p className="event-note-contributor-hint">Join an organization to add notes. <a href="/join">Join an organization</a></p>}
								<div className="event-note-entries">
									<div className="event-match-saved-note event-note-attributed-text">{eventData.notes[category]?.attributions.map((attribution, index) => <span
										className="event-note-attribution"
										key={`${index}-${attribution.contributorId}`}
										style={{ backgroundColor: noteAttributionColor(attribution.contributorId, attribution.contributorName) }}
										title={`Added by ${attribution.contributorName}`}
									>{renderLinkedTeamNumbers(attribution.text, league, season)}</span>)}</div>
									{!eventData.notes[category]?.content && <p>No {category.toLowerCase()} notes yet.</p>}
								</div>
								{eventData.canAddNotes && isEditingEventNote ? <>
									<label className="event-note-editor"><span>Shared {category} notes</span><textarea rows={8} maxLength={10000} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={`Add ${category.toLowerCase()} notes for this event...`} /></label>
									{noteConflict && <div className="event-note-conflict" role="alert">
										<span>These notes changed while you were editing. Your draft is still here, but saving it now would replace those changes.</span>
										<button type="button" onClick={() => {
											setDraft(eventData.notes[category]?.content || "");
											setNoteConflict(false);
											setError("");
										}}>Load latest notes</button>
									</div>}
									<div className="event-note-actions">
										<button className="search-button" type="button" disabled={saving || noteConflict || !draft.trim() || draft === (eventData.notes[category]?.content || "")} onClick={() => void save({
											action: "note",
											category,
											note: draft,
											baseContent: eventData.notes[category]?.content || "",
										}).catch(() => undefined)}>{saving ? "Saving..." : "Save shared notes"}</button>
										<button className="event-note-cancel" type="button" disabled={saving} onClick={() => {
											setDraft(eventData.notes[category]?.content || "");
											setNoteConflict(false);
											setError("");
											setIsEditingEventNote(false);
										}}>Cancel</button>
									</div>
								</> : eventData.canAddNotes && <div className="event-note-actions">
									<button className="event-note-edit" type="button" onClick={() => {
										setDraft(eventData.notes[category]?.content || "");
										setIsEditingEventNote(true);
									}}>Edit notes</button>
								</div>}
							</section>
						</div>
						<section className="event-qualifications" aria-labelledby="event-qualifications-heading">
							<details className="event-mobile-disclosure" key={isMobile ? "mobile" : "desktop"} open={!isMobile || Boolean(selectedMatchKey)}>
								<summary>
									<header className="event-qualifications-heading">
										<div><p className="section-kicker">Match scouting</p><h2 id="event-qualifications-heading">Qualification matches</h2></div>
										<p>Enter alliance and individual team scores, then save all changed scouting together.</p>
									</header>
								</summary>
								<button className="event-match-filter" type="button" aria-pressed={showAllMatches} onClick={() => setShowAllMatches((showingAll) => !showingAll)}>
									{showAllMatches ? "Show only my matches" : "Show all matches"}
								</button>
								{displayedMatches.length ? <div className="event-qualification-list">{displayedMatches.map((match) => {
								const hasNotes = matchPhases.some((phase) => Boolean(match.notes[phase]?.length)) || Boolean(match.autoPath) || match.autoSelections.length > 0 || match.scouting.length > 0 || match.allianceScouting.length > 0;
								const isEditing = editingMatchKey === match.matchKey;
								const featuresAccountTeam = match.teams.some((number) => highlightedTeamNumbers.includes(number));
								const canMapAuto = league === "FTC" && (season === "2025" || season === "2026");
								const autoDraft = matchAutoDrafts[match.matchKey] || initialAutoDraft(match);
								const mapSeason = season;
								const autoFieldProps = {
									fieldImage: mapSeason === "2025" ? field2025Image : field2026Image,
									seasonLabel: mapSeason === "2025" ? "2025–26" : "2026–27",
								};
								const selectedRobot = autoDraft.teamNumber ? eventData.activeRobots[autoDraft.teamNumber] : undefined;
								const selectedExistingAuto = selectedRobot?.autos.find((auto) => auto.id === autoDraft.autoId);
								const savedTeamSelection = match.autoSelections.find((selection) => selection.teamNumber === autoDraft.teamNumber);
								const autoMappingChanged = canMapAuto && Boolean(autoDraft.teamNumber) && (
									autoDraft.type === "new"
										? autoDraft.path.points.length >= 2
										: Boolean(selectedExistingAuto) && savedTeamSelection?.autoId !== autoDraft.autoId
								);
								const blueScoreClass = !match.completed || match.blueScore === match.redScore
									? ""
									: match.blueScore! > match.redScore! ? "dashboard-result-score-winning" : "dashboard-result-score-losing";
								const redScoreClass = !match.completed || match.redScore === match.blueScore
									? ""
									: match.redScore! > match.blueScore! ? "dashboard-result-score-winning" : "dashboard-result-score-losing";
								const is2026Scouting = league === "FTC" && season === "2026";
								const existingMatchNotes = matchPhases.flatMap((phase) =>
									(match.notes[phase] || []).map((note) => ({ ...note, phase })),
								);
								const changedScoutingRecords: MatchScoutingUpdate[] = match.teams.flatMap((teamNumber) => {
									const draft = matchScoutingDrafts[scoutingDraftKey(match.matchKey, teamNumber)] || scoutingDraftForTeam(match, teamNumber);
									return hasMatchScoutingChanged(draft, match, teamNumber) ? [{ teamNumber, ...draft }] : [];
								});
								const changedAllianceRecords: MatchAllianceScoutingUpdate[] = (["red", "blue"] as const).flatMap((alliance) => {
									const allianceKey = `${match.matchKey}:${alliance}`;
									const allianceDraft = matchAllianceScoutingDrafts[allianceKey] || allianceScoutingDraftFor(match, alliance);
									return hasAllianceScoutingChanged(allianceDraft, match, alliance) ? [{ alliance, ...allianceDraft }] : [];
								});
								return <details className="event-qualification" id={`qualification-${match.matchKey}`} key={match.matchKey} open={selectedMatchKey ? match.matchKey === selectedMatchKey : false}>
								<summary><strong className={featuresAccountTeam ? "event-qualification-featured" : undefined}>Q{match.qualificationNumber}</strong><time>{matchTimeLabel(match.scheduledTime)}</time>{hasNotes && <span className="event-qualification-note-indicator" role="img" aria-label="Notes saved" title="Notes saved"><NotesIcon /></span>}<span className="event-qualification-match-state">{match.completed ? `Final · ${match.blueScore ?? "—"}–${match.redScore ?? "—"}` : match.teams.length ? `${match.teams.length} teams` : "Teams unavailable"}</span></summary>
								<div className="event-qualification-content">
									<div className="dashboard-result-alliances event-qualification-alliances" aria-label={match.completed ? `Final score: blue ${match.blueScore}, red ${match.redScore}` : "Qualification alliances"}>
										<section className="dashboard-result-blue">
											<h4>Blue <strong className={blueScoreClass}>{match.blueScore ?? "—"}</strong></h4>
											<div>{match.blueTeams.length ? match.blueTeams.map((number) => <a href={searchTeamUrl(league, season, number)} key={number}>{number}</a>) : <small>Teams unavailable</small>}</div>
										</section>
										<section className="dashboard-result-red">
											<h4><strong className={redScoreClass}>{match.redScore ?? "—"}</strong> Red</h4>
											<div>{match.redTeams.length ? match.redTeams.map((number) => <a href={searchTeamUrl(league, season, number)} key={number}>{number}</a>) : <small>Teams unavailable</small>}</div>
										</section>
									</div>
									{league === "FTC" && season === "2026" && <section className="event-match-scouting-2026" aria-label="2026–27 scoring scouting">
										<header><div><h3>FTC match scoring</h3><p>Alliance totals and individual team scores</p></div></header>
										{existingMatchNotes.length > 0 && <details className="event-match-existing-notes">
											<summary>Existing notes <span>{existingMatchNotes.length}</span></summary>
											<div>{existingMatchNotes.map((note) => <article className="event-match-note-entry" key={note.id}>
												<strong>{note.phase}</strong>
												<p className="event-match-saved-note">{renderLinkedTeamNumbers(note.value, league, season)}</p>
												<small>Added by: {note.displayName}</small>
												{note.canDelete && <button className="event-match-note-delete" type="button" disabled={saving} onClick={() => {
													if (window.confirm("Delete this match note? This cannot be undone.")) {
														void save({ action: "delete-match-note", noteId: note.id }).catch(() => undefined);
													}
												}}>Delete note</button>}
											</article>)}</div>
										</details>}
										{eventData.canAddNotes ? <div className="event-match-scouting-alliances">
											{(["blue", "red"] as const).map((alliance) => {
												const allianceTeams = alliance === "red" ? match.redTeams : match.blueTeams;
												const allianceDraftKey = `${match.matchKey}:${alliance}`;
												const allianceDraft = matchAllianceScoutingDrafts[allianceDraftKey] || allianceScoutingDraftFor(match, alliance);
												return <section className={`event-match-scouting-alliance event-match-scouting-${alliance}`} key={alliance}>
													<div className="event-match-alliance-form">
														<h4>{alliance} alliance</h4>
														<div className="event-match-alliance-fields">
															<label><span>Tips</span><input aria-label={`${alliance} alliance tips`} type="number" min="0" max="10000" step="1" inputMode="numeric" value={allianceDraft.allianceTips} onChange={(event) => setMatchAllianceScoutingDrafts((drafts) => ({ ...drafts, [allianceDraftKey]: { ...allianceDraft, allianceTips: event.target.value } }))} /></label>
															<label><span>Auto points</span><input aria-label={`${alliance} alliance auto points`} type="number" min="0" max="10000" step="1" inputMode="numeric" value={allianceDraft.allianceAutoPoints} onChange={(event) => setMatchAllianceScoutingDrafts((drafts) => ({ ...drafts, [allianceDraftKey]: { ...allianceDraft, allianceAutoPoints: event.target.value } }))} /></label>
														</div>
													</div>
													{allianceTeams.map((team) => {
														const teamDraftKey = scoutingDraftKey(match.matchKey, team);
														const teamDraft = matchScoutingDrafts[teamDraftKey] || scoutingDraftForTeam(match, team);
														return <div className="event-match-team-form" key={team}>
															<strong>Team {team}</strong>
															<div className="event-match-team-fields">
																<label><span>Flowers</span><input aria-label={`Team ${team} flowers`} type="number" min="0" max="10000" step="1" inputMode="numeric" value={teamDraft.flower} onChange={(event) => setMatchScoutingDrafts((drafts) => ({ ...drafts, [teamDraftKey]: { ...teamDraft, flower: event.target.value } }))} /></label>
																<label><span>Pollen</span><input aria-label={`Team ${team} pollen`} type="number" min="0" max="10000" step="1" inputMode="numeric" value={teamDraft.pollen} onChange={(event) => setMatchScoutingDrafts((drafts) => ({ ...drafts, [teamDraftKey]: { ...teamDraft, pollen: event.target.value } }))} /></label>
																<label><span>Nectar</span><input aria-label={`Team ${team} nectar`} type="number" min="0" max="10000" step="1" inputMode="numeric" value={teamDraft.nectar} onChange={(event) => setMatchScoutingDrafts((drafts) => ({ ...drafts, [teamDraftKey]: { ...teamDraft, nectar: event.target.value } }))} /></label>
															</div>
															<details className="event-match-team-notes">
																<summary>{teamDraft.additionalNotes.trim() ? "Edit additional notes" : "＋ Additional notes"}</summary>
																<textarea aria-label={`Team ${team} additional notes`} rows={2} maxLength={10000} value={teamDraft.additionalNotes} onChange={(event) => setMatchScoutingDrafts((drafts) => ({ ...drafts, [teamDraftKey]: { ...teamDraft, additionalNotes: event.target.value } }))} placeholder="Notes about this team's match..." />
															</details>
														</div>;
													})}
												</section>;
											})}
										</div> : <p>Join an organization to add match scouting.</p>}
										{eventData.canAddNotes && <button className="event-match-scouting-save" type="button"
											disabled={saving || (!changedScoutingRecords.length && !changedAllianceRecords.length)}
											onClick={() => void save({
												action: "match-scouting-fields",
												matchKey: match.matchKey,
												teams: changedScoutingRecords,
												alliances: changedAllianceRecords,
											}).catch(() => undefined)}>
											{saving ? "Saving..." : "Save match scouting"}
										</button>}
									</section>}
									{!is2026Scouting && <>
									<header className="event-qualification-notes-heading"><h3>Scouting notes</h3>{canMapAuto && eventData.canAddNotes && <button className="event-qualification-edit" type="button" aria-expanded={isEditing} onClick={() => {
										if (isEditing) {
											setMatchAutoDrafts((current) => ({ ...current, [match.matchKey]: initialAutoDraft(match) }));
											setEditingMatchKey(null);
										} else {
											setEditingMatchKey(match.matchKey);
										}
									}}>{isEditing ? "Cancel auto edits" : <><PencilIcon />Edit autos</>}</button>}</header>
									<div className="event-match-saved-phases">{matchPhases.map((phase) => {
										const phaseNotes = match.notes[phase] || [];
										const draftKey = `${match.matchKey}-${phase}`;
										return <section key={phase}><h4>{phase} notes</h4>
											{phaseNotes.map((note) => <article className="event-match-note-entry" key={note.id}>
												<div className="event-match-saved-note">{renderLinkedTeamNumbers(note.value, league, season)}</div>
												<small>Added by: {note.displayName}</small>
												{note.canDelete && <button className="event-match-note-delete" type="button" disabled={saving} onClick={() => {
													if (window.confirm("Delete this match note? This cannot be undone.")) {
														void save({ action: "delete-match-note", noteId: note.id }).catch(() => undefined);
													}
												}}>Delete note</button>}
											</article>)}
											{!phaseNotes.length && <p>No notes yet</p>}
											{eventData.canAddNotes && <form className="event-match-note-form" onSubmit={(event) => {
												event.preventDefault();
												void save({ action: "match-note", matchKey: match.matchKey, category: phase, note: matchNoteDrafts[draftKey] || "" }).catch(() => undefined);
											}}>
												<label><span>Add {phase.toLowerCase()} note</span><textarea rows={3} maxLength={10000} value={matchNoteDrafts[draftKey] || ""} onChange={(event) => setMatchNoteDrafts((drafts) => ({ ...drafts, [draftKey]: event.target.value }))} placeholder={`Record ${phase.toLowerCase()} notes...`} /></label>
												<button className="search-button" type="submit" disabled={saving || !matchNoteDrafts[draftKey]?.trim()}>{saving ? "Adding..." : "Add note"}</button>
											</form>}
										</section>;
									})}</div>
									{canMapAuto && eventData.canAddNotes && <section className="event-match-auto-map">
										<h4>Qualification autos</h4>
										{isEditing ? <>
											<label className="event-auto-team-select"><span>Team</span><select required value={autoDraft.teamNumber} onChange={(event) => {
												const nextTeam = event.target.value;
												const selection = match.autoSelections.find((item) => item.teamNumber === nextTeam);
												setMatchAutoDrafts((current) => ({
													...current,
													[match.matchKey]: {
														teamNumber: nextTeam,
														type: selection ? "existing" : "new",
														autoId: selection?.autoId || "",
														path: selection?.path || EMPTY_AUTO_PATH,
													},
												}));
											}}>
												<option value="">Select a team in this match</option>
												{match.teams.map((number) => <option value={number} key={number}>{number}</option>)}
											</select></label>
											{autoDraft.teamNumber && <>
												<label className="event-auto-team-select"><span>Routine</span><select value={autoDraft.type} onChange={(event) => setMatchAutoDrafts((current) => ({
													...current,
													[match.matchKey]: { ...autoDraft, type: event.target.value === "existing" ? "existing" : "new", autoId: "" },
												}))}>
													<option value="new">Map a new auto</option>
													<option value="existing" disabled={!selectedRobot?.autos.length}>Select an existing auto</option>
												</select></label>
												{autoDraft.type === "existing" ? <>
													{selectedRobot?.autos.length ? <>
														<label className="event-auto-team-select"><span>Saved auto on {selectedRobot.name || "active robot"}</span><select required value={autoDraft.autoId} onChange={(event) => setMatchAutoDrafts((current) => ({
															...current,
															[match.matchKey]: { ...autoDraft, autoId: event.target.value },
														}))}>
															<option value="">Select an auto</option>
															{selectedRobot.autos.map((auto) => <option key={auto.id} value={auto.id}>{auto.name || "Unnamed auto"} ({auto.alliance})</option>)}
														</select></label>
														{selectedExistingAuto && <><AutoPathField key={mapSeason} path={selectedExistingAuto.path} {...autoFieldProps} /><small>Existing auto; selecting it will not change its saved path.</small></>}
													</> : <p>No saved autos are available. Choose “Map a new auto” to create one.</p>}
												</> : <>
													{!selectedRobot && <p>This team has no active robot; an unnamed robot will be created when this auto is saved.</p>}
													<AutoPathField key={mapSeason} path={autoDraft.path} editable {...autoFieldProps} onChange={(path) => setMatchAutoDrafts((current) => ({ ...current, [match.matchKey]: { ...autoDraft, path } }))} />
													<p>The mapped path will be added as an unnamed auto to this team’s active robot.</p>
												</>}
											</>}
										</> : <>
											{match.autoSelections.length > 0 ? match.autoSelections.map((selection) => <section className="event-match-saved-auto" key={selection.teamNumber}>
												<h5>Team {selection.teamNumber}: {selection.autoName || "Unnamed auto"}</h5>
												<AutoPathField key={mapSeason} path={selection.path} {...autoFieldProps} />
												<small>Recorded by {selection.displayName}</small>
											</section>) : match.autoPath
												? <><AutoPathField key={mapSeason} path={match.autoPath.path} {...autoFieldProps} /><small>Legacy path mapped by {match.autoPath.displayName}; select a team to associate an auto.</small></>
												: <p>No team autos recorded for this qualification.</p>}
										</>}
									</section>}
									{isEditing && <div className="event-match-save-actions">
										<button className="search-button" type="button" disabled={saving || !autoMappingChanged} onClick={async () => {
											try {
												await save({
													action: "match-scouting",
													matchKey: match.matchKey,
													...(autoMappingChanged ? {
														autoMapping: {
															teamNumber: autoDraft.teamNumber,
															type: autoDraft.type,
															...(autoDraft.type === "existing" ? { autoId: autoDraft.autoId } : { path: autoDraft.path }),
														},
													} : {}),
												});
												setEditingMatchKey(null);
											} catch {
												// Keep the editor open so the changes can be corrected and retried.
											}
										}}>{saving ? "Saving..." : "Save auto mapping"}</button>
										<span>{autoMappingChanged ? "Auto mapping changed" : "No auto changes"}</span>
									</div>}
								</>}
								</div>
								</details>;
								})}</div> : <p className="empty-event-results">{eventData.matches.length ? "No qualification matches featuring your account teams are available." : "No qualification matches are available for this event."}</p>}
							</details>
						</section>
						</div>
						{activeTab === "pit" && <section className="pit-scouting-panel" aria-labelledby="pit-scouting-heading">
							<header className="pit-scouting-heading">
								<div><p className="section-kicker">Robot profiles</p><h2 id="pit-scouting-heading">Pit Scouting</h2></div>
							</header>
							{pitPresenceError && <p className="lookup-warning" role="status">{pitPresenceError}</p>}
							{eventData.teams.length ? <div className="pit-scouting-team-list">{eventData.teams.map((team) => {
								const scouting = eventData.pitScouting[team.number];
								const robots = eventData.pitRobots[team.number] || [];
								const activeScouts = activePitScouts[team.number] || [];
								return <button className="pit-scouting-team-card" key={team.number} type="button" onClick={() => {
									setSelectedPitTeam(team.number);
									setPitRobotEdit(null);
									setPitRobotError("");
								}}>
									<span className="pit-team-card-heading"><strong>{league} {team.number}</strong>{team.name && <span>{team.name}</span>}
										{activeScouts.length > 0 && <span className="pit-team-card-active-scouts">{activeScouts.length === 1
											? `${activeScouts[0]} is scouting`
											: `${activeScouts.join(", ")} are scouting`}</span>}
									</span>
									<span className="pit-team-card-robot">{robots.find((robot) => !robot.endMonth)?.name || robots[0]?.name || "No profile yet"}</span>
									<span className="pit-team-card-status"><span className={`pit-scouting-status${scouting?.scouted ? " is-scouted" : ""}`}>{scouting?.scouted ? "Scouted" : "Not scouted"}</span></span>
									<span className="pit-team-card-attribution">{scouting?.updatedBy ? `Scouted by ${scouting.updatedBy}` : "Not scouted at this event"}</span>
									<span className="pit-team-card-updated">{scouting?.updatedAt ? new Date(scouting.updatedAt).toLocaleString() : "Click to view and edit robot profile"}</span>
								</button>;
							})}</div> : <p className="empty-event-results">No teams are listed for this event.</p>}
							{selectedPitTeam && <dialog open className="pit-robot-dialog" aria-label={`Team ${selectedPitTeam} robot profiles`} onClick={(event) => {
								if (event.target === event.currentTarget) {
									setSelectedPitTeam(null);
									setPitRobotEdit(null);
								}
							}}>
								<article>
									<header><div><p className="section-kicker">{league} {selectedPitTeam}</p><h2>{eventData.teams.find((team) => team.number === selectedPitTeam)?.name || `Team ${selectedPitTeam}`}</h2></div>
										<button type="button" aria-label="Close robot profiles" onClick={() => {
											setSelectedPitTeam(null);
											setPitRobotEdit(null);
										}}>×</button></header>
									{(eventData.pitRobots[selectedPitTeam] || []).map((robot) => <section className="pit-robot-card" key={robot.id}>
										{pitRobotEdit?.robotId === robot.id
											? <PitRobotEditor draft={pitRobotEdit} onChange={(next) => setPitRobotEdit(next)}
												onSubmit={savePitRobot} onCancel={() => { setPitRobotEdit(null); setPitRobotError(""); }}
												saving={pitRobotSaving} error={pitRobotError} showCapabilities={league === "FTC" && season === "2026"} />
											: <>
												<header><h3>{robot.name || "Unnamed robot"}{robot.endMonth ? <small> · Retired</small> : <small> · Current</small>}</h3>
													<button className="pit-robot-edit-button" type="button" onClick={() => startPitRobotEdit(robot)}>Edit robot</button></header>
												<p>{robot.description || "No robot description added."}</p>
												{robot.imageUrls.length > 0 && <div className="pit-robot-images">{robot.imageUrls.map((image, index) => <img src={image.url} alt={`${robot.name || "Robot"} photo ${index + 1}`} key={`${robot.id}-${index}`} />)}</div>}
												<div className="pit-robot-details"><span>Built {robot.startMonth || "not recorded"}</span>
													<span>Last updated {robot.updatedAt ? new Date(robot.updatedAt).toLocaleString() : "Not updated"}</span>
													{robot.updatedBy && <span>By {robot.updatedBy}</span>}
												</div>
												{robot.autos.length > 0 && <div className="pit-robot-autos"><h4>Autonomous routines</h4>{robot.autos.map((auto) => <span key={auto.id}>{auto.name || "Unnamed auto"} · {auto.alliance}{auto.score === null ? "" : ` · ${auto.score} pts`}</span>)}</div>}
												<div className="pit-robot-capabilities">
													{Object.entries(robot.scoringCapabilities).filter(([, value]) => value === true || typeof value === "string")
														.map(([name, value]) => <span key={name}>{name.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)}: {String(value)}</span>)}
												</div>
											</>}
									</section>)}
									{!(eventData.pitRobots[selectedPitTeam] || []).length && <p className="empty-event-results">This team has no robot profiles yet.</p>}
									{pitRobotEdit?.robotId === null
										? <PitRobotEditor draft={pitRobotEdit} onChange={(next) => setPitRobotEdit(next)}
											onSubmit={savePitRobot} onCancel={() => { setPitRobotEdit(null); setPitRobotError(""); }}
											saving={pitRobotSaving} error={pitRobotError} showCapabilities={league === "FTC" && season === "2026"} />
										: !(eventData.pitRobots[selectedPitTeam] || []).length
											? <button className="search-button pit-robot-create-button" type="button" onClick={() => startPitRobotEdit()}>Create robot profile</button>
											: null}
								</article>
							</dialog>}
						</section>}
						{activeTab === "match" && <section className="match-scouting-panel" aria-labelledby="match-scouting-heading">
							<header className="pit-scouting-heading">
								<div><p className="section-kicker">Qualification schedule</p><h2 id="match-scouting-heading">Match Scouting</h2></div>
								<p>Choose any qualification to record robot performance. Results and scores are shown when FIRST publishes them.</p>
							</header>
							{eventData.matches.length ? <div className="match-scouting-match-list">
								{eventData.matches.map((match) => <article className={`match-scouting-match${match.completed ? " is-completed" : ""}`} key={match.matchKey}>
									<header><h3>Qualification {match.qualificationNumber}</h3><span>{match.completed ? "Final" : matchTimeLabel(match.scheduledTime)}</span></header>
									<div className="match-scouting-result">
										<div className="match-scouting-result-alliance match-scouting-blue"><span>Blue</span><strong>{match.blueScore === null ? "—" : match.blueScore}</strong><small>{match.blueTeams.join(" · ") || "Teams TBD"}</small></div>
										<div className="match-scouting-result-alliance match-scouting-red"><span>Red</span><strong>{match.redScore === null ? "—" : match.redScore}</strong><small>{match.redTeams.join(" · ") || "Teams TBD"}</small></div>
									</div>
									<p className="match-scouting-status">{match.completed ? "Match complete" : "Awaiting results"}</p>
									<div className="match-scouting-active-scouts">
										{match.scoutingLocks.red && <span>{match.scoutingLocks.red.displayName} is scouting {match.scoutingLocks.red.mode === "both" ? "both alliances" : "red"}</span>}
										{match.scoutingLocks.blue && match.scoutingLocks.blue.mode !== "both" && <span>{match.scoutingLocks.blue.displayName} is scouting blue</span>}
										{!match.scoutingLocks.red && !match.scoutingLocks.blue && <span>No one is scouting this match</span>}
									</div>
									<button className="match-scouting-open" type="button" onClick={() => {
										setScoutingPendingMatchKey(match.matchKey);
										setMatchScoutingError("");
									}}>{match.scouting.length ? "Scout / edit match" : "Scout this match"}</button>
								</article>)}</div> : <p className="empty-event-results">No qualification matches are available for this event.</p>}
							{(scoutingPendingMatchKey || scoutingMatchKey) && eventData.matches.map((match) => match.matchKey === (scoutingPendingMatchKey || scoutingMatchKey)
								? <MatchScoutingDialog key={match.matchKey} match={match} started={match.matchKey === scoutingMatchKey}
									allianceMode={scoutingAllianceMode}
									drafts={robotScoutingDrafts}
									allianceTipDrafts={allianceTipDrafts}
									onDraftChange={(teamNumber, nextDraft) => setRobotScoutingDrafts((drafts) => ({
										...drafts, [scoutingDraftKey(match.matchKey, teamNumber)]: nextDraft,
									}))}
									onAllianceTipsChange={(alliance, tips) => setAllianceTipDrafts((current) => ({
										...current, [`${match.matchKey}:${alliance}`]: tips,
									}))}
									saving={savingAlliances} finishing={finishingScouting} error={matchScoutingError} locks={match.scoutingLocks}
									onClose={() => {
										if (match.matchKey === scoutingMatchKey) void closeScoutingMatch();
										else setScoutingPendingMatchKey(null);
									}}
									onStart={(mode) => void startScoutingMatch(match, mode)}
									onDone={() => void finishScoutingMatch(match)} />
								: null)}
						</section>}
					</>}
				</div>
			</main>
		</Protected>
	);
}

function PitRobotEditor({ draft, onChange, onSubmit, onCancel, saving, error, showCapabilities }: {
	draft: PitRobotEditDraft;
	onChange: (draft: PitRobotEditDraft) => void;
	onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
	onCancel: () => void;
	saving: boolean;
	error: string;
	showCapabilities: boolean;
}) {
	function updateCapabilities(patch: Partial<PitRobotCapabilities>) {
		onChange({ ...draft, scoringCapabilities: { ...draft.scoringCapabilities, ...patch } });
	}

	return <form className="pit-robot-edit-form" onSubmit={onSubmit}>
		<h3>{draft.robotId ? "Edit robot profile" : "Create a robot profile"}</h3>
		<label>Robot name<input maxLength={120} value={draft.name} onChange={(event) => onChange({ ...draft, name: event.target.value })} /></label>
		<label>First built<input type="month" value={draft.startMonth} onChange={(event) => onChange({ ...draft, startMonth: event.target.value })} /></label>
		<label>Retired<input type="month" value={draft.endMonth} onChange={(event) => onChange({ ...draft, endMonth: event.target.value })} /></label>
		<label>Robot description<textarea maxLength={2000} rows={4} value={draft.description} onChange={(event) => onChange({ ...draft, description: event.target.value })} /></label>
		{showCapabilities && <fieldset className="pit-robot-capability-editor">
			<legend>2026–27 scoring capabilities</legend>
			<label><input type="checkbox" checked={draft.scoringCapabilities.flower} onChange={(event) => updateCapabilities({ flower: event.target.checked })} /> Scores flowers</label>
			{draft.scoringCapabilities.flower && <div className="pit-robot-capability-options">
				{(["Take from", "Input into"] as const).map((action) => <label key={action}><input type="checkbox" checked={draft.scoringCapabilities.flowerActions.includes(action)} onChange={(event) => {
					const flowerActions = event.target.checked
						? [...draft.scoringCapabilities.flowerActions, action]
						: draft.scoringCapabilities.flowerActions.filter((savedAction) => savedAction !== action);
					updateCapabilities({ flowerActions });
				}} />{action}</label>)}
			</div>}
			<label><input type="checkbox" checked={draft.scoringCapabilities.hive} onChange={(event) => updateCapabilities({
				hive: event.target.checked,
				...(!event.target.checked ? { hivePosition: null, hiveShooterType: null } : {}),
			})} /> Scores in the hive</label>
			{draft.scoringCapabilities.hive && <>
				<label>Hive position<select value={draft.scoringCapabilities.hivePosition || ""} onChange={(event) => updateCapabilities({
					hivePosition: event.target.value === "Underhand" || event.target.value === "Overhand" ? event.target.value : null,
					hiveShooterType: null,
				})}>
					<option value="">Choose position</option><option value="Underhand">Underhand</option><option value="Overhand">Overhand</option>
				</select></label>
				{draft.scoringCapabilities.hivePosition && <label>Shooter type<select value={draft.scoringCapabilities.hiveShooterType || ""} onChange={(event) => updateCapabilities({
					hiveShooterType: event.target.value === "Fixed" || event.target.value === "Dynamic" ? event.target.value : null,
				})}>
					<option value="">Choose type</option><option value="Fixed">Fixed</option><option value="Dynamic">Dynamic</option>
				</select></label>}
			</>}
		</fieldset>}
		{error && <p className="lookup-error" role="alert">{error}</p>}
		<div className="pit-robot-edit-actions">
			<button className="search-button" type="submit" disabled={saving}>{saving ? "Saving..." : draft.robotId ? "Save robot profile" : "Create robot profile"}</button>
			<button type="button" disabled={saving} onClick={onCancel}>Cancel</button>
		</div>
	</form>;
}

function MatchScoutingDialog({ match, started, allianceMode, drafts, allianceTipDrafts, onDraftChange, onAllianceTipsChange, saving, finishing, error, locks, onClose, onStart, onDone }: {
	match: EventMatch;
	started: boolean;
	allianceMode: "blue" | "red" | "both";
	drafts: Record<string, RobotScoutingDraft>;
	allianceTipDrafts: Record<string, { auto: number; teleop: number }>;
	onDraftChange: (teamNumber: string, draft: RobotScoutingDraft) => void;
	onAllianceTipsChange: (alliance: "red" | "blue", tips: { auto: number; teleop: number }) => void;
	saving: Record<string, boolean>;
	finishing: boolean;
	error: string;
	locks: MatchScoutingLocks;
	onClose: () => void;
	onStart: (mode: "blue" | "red" | "both") => void;
	onDone: () => void;
}) {
	return <dialog open className="match-scouting-dialog" aria-label={`Scout qualification ${match.qualificationNumber}`} onClick={(event) => {
		if (event.target === event.currentTarget) onClose();
	}}>
		<article>
			<header><div><p className="section-kicker">Match scouting</p><h2>Qualification {match.qualificationNumber}</h2></div>
				<button type="button" aria-label="Close match scouting" onClick={onClose}>×</button></header>
			<p className="match-scouting-dialog-result">
				Blue {match.blueScore === null ? "—" : match.blueScore} · Red {match.redScore === null ? "—" : match.redScore}
			</p>
			{!started ? <>
				<div className="match-scouting-lock-options">
					{(["both", "blue", "red"] as const).map((mode) => {
						const isBlocked = mode === "both"
							? Boolean((locks.red && !locks.red.isMine) || (locks.blue && !locks.blue.isMine))
							: mode === "red" ? Boolean(locks.red && !locks.red.isMine) : Boolean(locks.blue && !locks.blue.isMine);
						return <button className={`match-scouting-choice match-scouting-choice-${mode}`} type="button" key={mode} disabled={isBlocked} onClick={() => onStart(mode)}>
							{mode === "both" ? "Scout both" : `Scout ${mode}`}
						</button>;
					})}
				</div>
				<div className="match-scouting-active-scouts">
					{locks.red && <span>{locks.red.displayName} is scouting {locks.red.mode === "both" ? "both alliances" : "red"}</span>}
					{locks.blue && locks.blue.mode !== "both" && <span>{locks.blue.displayName} is scouting blue</span>}
					{!locks.red && !locks.blue && <span>No one is scouting this match</span>}
				</div>
				{error && <p className="lookup-error" role="alert">{error}</p>}
			</> : <>
			<p className="match-scouting-lock-instructions">You’re scouting {allianceMode === "both" ? "both alliances" : `${allianceMode} alliance`}.</p>
			{error && <p className="lookup-error" role="alert">{error}</p>}
			<div className="match-scouting-modal-sides">
				{(["blue", "red"] as const).filter((alliance) => allianceMode === "both" || allianceMode === alliance).map((alliance) => {
					const teamNumbers = alliance === "blue" ? match.blueTeams : match.redTeams;
					const existingTips = match.scouting.find((record) => teamNumbers.includes(record.teamNumber));
					const allianceTips = allianceTipDrafts[`${match.matchKey}:${alliance}`] || {
						auto: existingTips?.autoAllianceTips ?? 0,
						teleop: existingTips?.teleopAllianceTips ?? 0,
					};
					return <section className={`match-scouting-modal-side match-scouting-${alliance}`} key={alliance}>
						<header><h3>{alliance} alliance</h3><span>{teamNumbers.join(" · ") || "No teams assigned"}</span></header>
						<h4>Alliance tips</h4>
						<div className="match-scouting-counters">
							<CountControl label="Auto alliance tips" value={allianceTips.auto} onChange={(value) => onAllianceTipsChange(alliance, { ...allianceTips, auto: value })} />
							<CountControl label="TeleOp alliance tips" value={allianceTips.teleop} onChange={(value) => onAllianceTipsChange(alliance, { ...allianceTips, teleop: value })} />
						</div>
						{teamNumbers.map((team) => {
							const key = scoutingDraftKey(match.matchKey, team);
							const draft = drafts[key] || robotScoutingDraftForTeam(match, team);
							const update = (patch: Partial<RobotScoutingDraft>) => onDraftChange(team, { ...draft, ...patch });
							return <div className="match-scouting-robot" key={team}>
								<h4>Team {team}</h4>
								<div className="match-scouting-counters">
									<CountControl label="Auto pollen" value={draft.autoPollen} onChange={(value) => update({ autoPollen: value })} />
									<CountControl label="Auto nectar" value={draft.autoNectar} onChange={(value) => update({ autoNectar: value })} />
									<CountControl label="TeleOp pollen" value={draft.teleopPollen} onChange={(value) => update({ teleopPollen: value })} />
									<CountControl label="TeleOp nectar" value={draft.teleopNectar} onChange={(value) => update({ teleopNectar: value })} />
								</div>
								<div className="match-scouting-toggles">
									<ScoutingToggle label="Left in Auto" value={draft.autoLeft} onChange={(value) => update({ autoLeft: value })} />
									<ScoutingToggle label="Parked in Auto" value={draft.autoParked} onChange={(value) => update({ autoParked: value })} />
									<ScoutingToggle label="Parked in Endgame" value={draft.endgameParked} onChange={(value) => update({ endgameParked: value })} />
								</div>
							</div>;
						})}
					</section>;
				})}
			</div>
			<button className="match-scouting-done" type="button" disabled={finishing || Object.values(saving).some(Boolean)} onClick={onDone}>
				{finishing ? "Saving..." : "Done"}
			</button>
			</>}
		</article>
	</dialog>;
}

function CountControl({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
	return <div className="match-scouting-counter">
		<span>{label}</span>
		<div><button type="button" aria-label={`Decrease ${label}`} disabled={value <= 0} onClick={() => onChange(Math.max(0, value - 1))}>−</button>
			<output aria-label={`${label} count`}>{value}</output>
			<button type="button" aria-label={`Increase ${label}`} disabled={value >= 10000} onClick={() => onChange(Math.min(10000, value + 1))}>+</button></div>
	</div>;
}

function ScoutingToggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
	return <button className={`match-scouting-toggle${value ? " is-selected" : ""}`} type="button" aria-pressed={value}
		onClick={() => onChange(!value)}><span>{label}</span><strong>{value ? "Yes" : "No"}</strong></button>;
}

function SearchIcon() {
	return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.3" /><path d="m15.5 15.5 4.2 4.2" /></svg>;
}

function PencilIcon() {
	return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5.5 4 4M4 20l4.2-.8L19 8.4a2.1 2.1 0 0 0-3-3L5.2 16.2 4 20Z" /></svg>;
}

function NotesIcon() {
	return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2v-12.5a2 2 0 0 1 2-2Z" /><path d="M14 4v4h4M8.5 12h7M8.5 15.5h7" /></svg>;
}

function PhotoIcon() {
	return <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.4" /><path d="m5 17 5-4.5 3.2 2.6 2.3-2 3.5 3.1" /></svg>;
}
