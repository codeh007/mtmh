import { z } from "zod";

export const connectionsPanel = "connections";
const resultCodes = [
	"connection_state_invalid",
	"github_authorization_failed",
	"github_app_not_configured",
	"github_unavailable",
	"dependency_failed",
	"unauthenticated",
	"failed",
] as const;

export type ConnectionResult = (typeof resultCodes)[number];
export type ConnectionsLocation =
	| { connection?: string; result?: never }
	| { result?: ConnectionResult; connection?: never };

export function connectionResult(code: unknown): ConnectionResult {
	return resultCodes.find((value) => value === code) ?? "failed";
}

export function connectionsHref(location: ConnectionsLocation = {}) {
	const params = new URLSearchParams({ panel: connectionsPanel });
	if (location.connection) params.set("connection", location.connection);
	if (location.result) params.set("result", location.result);
	return `/harness/?${params}`;
}

const connectionId = z.uuid();
export function parseConnections(
	params: URLSearchParams,
): ConnectionsLocation | null {
	if (params.get("panel") !== connectionsPanel) return null;
	if (params.size === 1) return {};
	if (params.size === 2) {
		const id = connectionId.safeParse(params.get("connection"));
		if (id.success) return { connection: id.data };
		const result = resultCodes.find((value) => params.get("result") === value);
		if (result) return { result };
	}
	if (
		params.size === 3 &&
		/^[1-9]\d{0,19}$/.test(params.get("installation_id") ?? "") &&
		["install", "update"].includes(params.get("setup_action") ?? "")
	)
		return {};
	return null;
}
