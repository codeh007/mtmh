import { createDeveloperApi } from "../src/client/developer-api.js";
import { createRequests } from "../src/client/requests.js";
import type { GomtmSession } from "../src/session.js";

export function developerApi(fetch: GomtmSession["fetch"]) {
	return createDeveloperApi(
		createRequests(
			{ signal: new AbortController().signal, fetch },
			new AbortController().signal,
		),
	);
}
