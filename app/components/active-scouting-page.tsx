import { useAuth } from "@clerk/react-router";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { Protected } from "../protected";
import { TopNavigation } from "../components/top-navigation";

type ActiveEvent = {
	league: "FTC" | "FRC";
	season: string;
	eventCode: string;
	eventName: string;
};

async function readResponse<T>(response: Response): Promise<T> {
	const text = await response.text();
	try {
		return JSON.parse(text) as T;
	} catch {
		throw new Error(text || `Request failed (${response.status}).`);
	}
}

export default function ActiveScoutingPage() {
	const { getToken } = useAuth();
	const location = useLocation();
	const navigate = useNavigate();
	const [status, setStatus] = useState("Opening the active event…");
	const [error, setError] = useState("");

	useEffect(() => {
		let cancelled = false;
		async function openActiveEvent() {
			try {
				const token = await getToken();
				const response = await fetch("/api/active-event", {
					headers: token ? { Authorization: `Bearer ${token}` } : undefined,
				});
				const data = await readResponse<{ activeEvent?: ActiveEvent | null; error?: string }>(response);
				if (!response.ok) throw new Error(data.error || "Could not load the active event.");
				if (cancelled) return;
				if (!data.activeEvent) {
					setStatus("");
					return;
				}
				const tab = location.pathname === "/pit-scouting" ? "pit" : "match";
				const url = `/events/${data.activeEvent.league}/${encodeURIComponent(data.activeEvent.season)}/${encodeURIComponent(data.activeEvent.eventCode)}?${new URLSearchParams({ tab })}`;
				navigate(url, { replace: true });
			} catch (loadError) {
				if (!cancelled) {
					setStatus("");
					setError(loadError instanceof Error ? loadError.message : "Could not load the active event.");
				}
			}
		}
		void openActiveEvent();
		return () => { cancelled = true; };
	}, [getToken, location.pathname, navigate]);

	return <Protected requireOrganization={false}>
		<main className="home-shell">
			<TopNavigation currentPage="scouting" />
			<section className="live-search-help">
				<p className="section-kicker">Winterberry League</p>
				<h1>Scouting</h1>
				<div className="scouting-subtabs" role="tablist" aria-label="Scouting type">
					<a role="tab" aria-selected={location.pathname !== "/pit-scouting"} className={location.pathname !== "/pit-scouting" ? "active" : ""} href="/match-scouting">Match Scouting</a>
					<a role="tab" aria-selected={location.pathname === "/pit-scouting"} className={location.pathname === "/pit-scouting" ? "active" : ""} href="/pit-scouting">Pit Scouting</a>
				</div>
				{status && <p role="status">{status}</p>}
				{error && <p className="lookup-error" role="alert">{error}</p>}
				{!status && !error && <><p>No active scouting event is set for your organization. Open an event and select “Set as active scouting event” to use these tabs.</p><a className="compare-page-link" href="/events">Find an event →</a></>}
			</section>
		</main>
	</Protected>;
}
