export const harnessHome = "/harness/";
export const harnessSecurityDestination = "/harness/?settings=security";
export const harnessSecurityFailure = `${harnessSecurityDestination}&social_error=social_failed`;
export const harnessLogoutDestination = "/harness/?settings=logout";
export const harnessArchiveDestination = "/harness/?settings=archive";
export const harnessTokensDestination = "/harness/?settings=tokens";
export const harnessCreateTokenDestination = `${harnessTokensDestination}&create=1`;
export const harnessOAuthAppsDestination = "/harness/?settings=oauth-apps";
export const harnessEnvironmentsDestination = "/harness/?settings=environments";

const accountDestinations = new Set([
	harnessEnvironmentsDestination,
	harnessLogoutDestination,
	harnessArchiveDestination,
	harnessTokensDestination,
	harnessCreateTokenDestination,
	harnessOAuthAppsDestination,
]);

export function harnessSecurityReturn(path: string) {
	if (path === harnessSecurityDestination) return "success";
	return path === harnessSecurityFailure ? "error" : undefined;
}

export function harnessAccountDestination(path: string) {
	if (accountDestinations.has(path)) return path;
	return harnessSecurityReturn(path) ? harnessSecurityDestination : null;
}

export function parseHarnessSession(search: URLSearchParams) {
	const id = search.get("session");
	return search.getAll("session").length === 1 &&
		id &&
		/^[\w-]{1,128}$/.test(id)
		? id
		: null;
}

export const sessionUnavailablePanel = "gomtm-session-unavailable";
