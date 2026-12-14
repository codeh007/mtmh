import type { DeveloperApi } from "../src/client/developer-api.js";

export function developerApi(overrides: Partial<DeveloperApi>): DeveloperApi {
	const unexpected = async () => {
		throw new Error("Unexpected developer API operation");
	};
	return {
		signal: new AbortController().signal,
		listTokens: unexpected,
		listBuckets: unexpected,
		createToken: unexpected,
		revokeToken: unexpected,
		listOAuthApps: unexpected,
		createOAuthApp: unexpected,
		updateOAuthApp: unexpected,
		deleteOAuthApp: unexpected,
		rotateOAuthAppSecret: unexpected,
		...overrides,
	};
}
