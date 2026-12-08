import { useAuth } from "@clerk/react-router";
import { useEffect, useState } from "react";
import type { Route } from "./+types/leaderboard";
import { Protected } from "../protected";
import { TopNavigation } from "../components/top-navigation";

type ActiveEvent = { league: "FTC" | "FRC"; season: string; eventCode: string; eventName: string };
type RankedTeam = {
	teamNumber: string;
	name: string;
	logoUrl: string | null;
	rank: number;
	averageAuto: number | null;
	averageTeleop: number | null;
	rankingPoints: number | null;
	wins: number | null;
	losses: number | null;
	ties: number | null;
};
type TeamMover = { teamNumber: string; name: string; logoUrl: string | null; previousRank: number; rank: number; change: number };
type LeaderboardPayload = {
	activeEvent?: ActiveEvent | null;
	season?: string;
	view?: "league" | "event";
	leaderboard?: {
		rankings: RankedTeam[];
		movers: TeamMover[];
		previousSnapshotAt: string | null;
		updatedAt: string;
		warning: string | null;
	} | null;
	error?: string;
};

async function readResponse<T>(response: Response): Promise<T> {
	const text = await response.text();
	try {
		return JSON.parse(text) as T;
	} catch {
		throw new Error(text || `Request failed (${response.status}).`);
	}
}

function teamHref(league: "FTC" | "FRC", season: string, teamNumber: string) {
	return `/home?${new URLSearchParams({ league, season, team: teamNumber })}`;
}

function snapshotLabel(value: string | null) {
	if (!value) return "No previous snapshot yet";
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function metricLabel(value: number | null) {
	return value === null ? "—" : value.toFixed(1);
}

function TeamIdentity({ teamNumber, name, logoUrl }: { teamNumber: string; name: string; logoUrl: string | null }) {
	const [logoFailed, setLogoFailed] = useState(false);
	return <>
		<span className="leaderboard-team-logo">
			{logoUrl && !logoFailed
				? <img src={logoUrl} alt={`FTC ${teamNumber} team logo`} loading="lazy" decoding="async" onError={() => setLogoFailed(true)} />
				: <span aria-hidden="true">{teamNumber}</span>}
		</span>
		<span className="leaderboard-team-copy"><strong>FTC {teamNumber}</strong>{name && <span>{name}</span>}</span>
	</>;
}

export function meta({}: Route.MetaArgs) {
	return [{ title: "Leaderboard | Scout 5837" }, { name: "description", content: "Official FTC event rankings and recent rank changes." }];
}

export default function LeaderboardPage() {
	const { getToken } = useAuth();
	const [data, setData] = useState<LeaderboardPayload | null>(null);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);
	const [refreshKey, setRefreshKey] = useState(0);
	const [activeTab, setActiveTab] = useState<"league" | "event">("league");

	useEffect(() => {
		let cancelled = false;
		async function loadLeaderboard() {
			setLoading(true);
			setError("");
			try {
				const token = await getToken();
				const response = await fetch(`/api/leaderboard?view=${activeTab}`, {
					cache: "no-store",
					headers: token ? { Authorization: `Bearer ${token}` } : undefined,
				});
				const result = await readResponse<LeaderboardPayload>(response);
				if (!response.ok) {
					if (!cancelled) setData(result);
					throw new Error(result.error || "Could not load the leaderboard.");
				}
				if (!cancelled) setData(result);
			} catch (loadError) {
				if (!cancelled) setError(loadError instanceof Error ? loadError.message : "Could not load the leaderboard.");
			} finally {
				if (!cancelled) setLoading(false);
			}
		}
		void loadLeaderboard();
		return () => { cancelled = true; };
	}, [activeTab, getToken, refreshKey]);

	const event = data?.activeEvent || null;
	const leaderboard = data?.leaderboard || null;
	const season = data?.season || event?.season || "2026";
	const teamLeague = activeTab === "event" && event ? event.league : "FTC";

	return <Protected requireOrganization={false}>
		<main className="home-shell">
			<TopNavigation currentPage="leaderboard" />
			<div className="leaderboard-page">
				<header className="leaderboard-heading">
					<div>
						<p className="section-kicker">Official FIRST FTC rankings</p>
						<h1>Leaderboard</h1>
						<p>{activeTab === "league" ? `Winterberry League · ${season} season` : event ? `${event.eventName} · ${event.season} season` : "Active FTC event"}</p>
					</div>
					<button className="event-scouting-toggle" type="button" disabled={loading} onClick={() => setRefreshKey((key) => key + 1)}>
						{loading ? "Refreshing…" : "↻ Refresh leaderboard"}
					</button>
				</header>
				<div className="leaderboard-tabs" role="tablist" aria-label="Leaderboard type">
					{([["league", "League leaderboard"], ["event", "Event leaderboard"]] as const).map(([tab, label]) => <button
						key={tab}
						id={`leaderboard-tab-${tab}`}
						type="button"
						role="tab"
						aria-selected={activeTab === tab}
						aria-controls="leaderboard-panel"
						className={activeTab === tab ? "active" : ""}
						onClick={() => setActiveTab(tab)}
					>{label}</button>)}
				</div>
				{loading && <p className="event-page-status" aria-busy="true">Loading FIRST rankings…</p>}
				{error && <p className="lookup-error" role="alert">{error}</p>}
				{!loading && !error && !leaderboard && activeTab === "event" && !event && <section className="leaderboard-empty">
					<h2>No active event</h2>
					<p>Set an FTC event as your organization’s active scouting event to see its event leaderboard.</p>
					<a className="compare-page-link" href="/events">Find an event →</a>
				</section>}
				{leaderboard && <section id="leaderboard-panel" role="tabpanel" aria-labelledby={`leaderboard-tab-${activeTab}`}>
					{leaderboard.warning && <p className="lookup-warning" role="status">{leaderboard.warning}</p>}
					<section className="leaderboard-movers" aria-labelledby="leaderboard-movers-heading">
						<div className="leaderboard-section-heading">
							<div><p className="section-kicker">Since the last saved FIRST response</p><h2 id="leaderboard-movers-heading">Recent movers</h2></div>
							<p>Previous snapshot: {snapshotLabel(leaderboard.previousSnapshotAt)}</p>
						</div>
						{leaderboard.movers.length ? <ul>
							{leaderboard.movers.slice(0, 8).map((mover) => <li key={mover.teamNumber}>
								<a href={teamHref(teamLeague, season, mover.teamNumber)}><TeamIdentity teamNumber={mover.teamNumber} name={mover.name} logoUrl={mover.logoUrl} /></a>
								<span className={mover.change > 0 ? "leaderboard-move-up" : "leaderboard-move-down"} aria-label={`${Math.abs(mover.change)} places ${mover.change > 0 ? "up" : "down"}`}>
									{mover.change > 0 ? "↑" : "↓"} {Math.abs(mover.change)}
								</span>
								<small>#{mover.previousRank} → #{mover.rank}</small>
							</li>)}
						</ul> : <p className="leaderboard-empty-copy">{leaderboard.previousSnapshotAt
							? "No teams have changed rank since the previous snapshot."
							: "This is the first saved snapshot. Rank changes will appear after the next refresh."}</p>}
					</section>
					<section className="leaderboard-rankings" aria-labelledby="leaderboard-rankings-heading">
						<div className="leaderboard-section-heading"><div><p className="section-kicker">{activeTab === "league" ? "FIRST Winterberry League rankings" : "FIRST event rankings"}</p><h2 id="leaderboard-rankings-heading">Team standings</h2></div><p>Updated {snapshotLabel(leaderboard.updatedAt)}</p></div>
						<p className="leaderboard-metric-note">Auto and teleop are qualification alliance averages from FIRST match scores; each team receives the average for its alliance.</p>
						<div className="leaderboard-table-wrap">
							<table>
								<thead><tr><th scope="col">Rank</th><th scope="col">Team</th><th scope="col">Avg Auto</th><th scope="col">Avg TeleOp</th><th scope="col">Ranking Points</th><th scope="col">Wins</th><th scope="col">Losses</th><th scope="col">Ties</th></tr></thead>
								<tbody>{leaderboard.rankings.map((team) => <tr key={team.teamNumber}>
									<td>{team.rank}</td>
									<td><a href={teamHref(teamLeague, season, team.teamNumber)}><TeamIdentity teamNumber={team.teamNumber} name={team.name} logoUrl={team.logoUrl} /></a></td>
									<td>{metricLabel(team.averageAuto)}</td><td>{metricLabel(team.averageTeleop)}</td><td>{metricLabel(team.rankingPoints)}</td>
									<td>{team.wins ?? "—"}</td><td>{team.losses ?? "—"}</td><td>{team.ties ?? "—"}</td>
								</tr>)}</tbody>
							</table>
						</div>
					</section>
				</section>}
			</div>
		</main>
	</Protected>;
}
