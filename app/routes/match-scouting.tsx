import type { Route } from "./+types/match-scouting";
import ActiveScoutingPage from "../components/active-scouting-page";

export function meta({}: Route.MetaArgs) {
	return [{ title: "Match Scouting | Scout 5837" }];
}

export default ActiveScoutingPage;
