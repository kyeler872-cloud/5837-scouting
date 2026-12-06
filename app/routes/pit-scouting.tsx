import type { Route } from "./+types/pit-scouting";
import ActiveScoutingPage from "../components/active-scouting-page";

export function meta({}: Route.MetaArgs) {
	return [{ title: "Pit Scouting | Scout 5837" }];
}

export default ActiveScoutingPage;
