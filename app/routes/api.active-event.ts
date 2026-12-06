import { verifyToken } from "@clerk/backend";
import type { Route } from "./+types/api.active-event";
import { cloudflareContext } from "../cloudflare-context";
import { getOrganizationMembership } from "../organizations.server";

type ActiveEventEnv = Env & {
	CLERK_SECRET_KEY?: string;
	SCOUTING_DB?: D1Database;
};

function json(data: unknown, status = 200) {
	return Response.json(data, { status, headers: { "cache-control": "private, no-store" } });
}

export async function loader({ request, context }: Route.LoaderArgs) {
	const env = context.get(cloudflareContext).env as ActiveEventEnv;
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
	const organization = await getOrganizationMembership(env.SCOUTING_DB, session.sub);
	if (!organization) return json({ activeEvent: null });
	const activeEvent = await env.SCOUTING_DB.prepare(`SELECT league, season, event_code AS eventCode, event_name AS eventName,
		updated_by_account_name AS updatedBy, updated_at AS updatedAt
		FROM active_events WHERE organization_id = ?`)
		.bind(organization.organization_id)
		.first<{
			league: "FTC" | "FRC";
			season: string;
			eventCode: string;
			eventName: string;
			updatedBy: string;
			updatedAt: string;
		}>();
	return json({ activeEvent: activeEvent || null });
}
