import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { z } from "zod";

export type PersonalApiToken = {
	id: string;
	name: string;
	prefix: string;
	created_at: string;
	last_used_at: string | null;
	revoked_at: string | null;
	scopes: string[];
	expires_at: string | null;
};
export type StorageBucket = {
	id: string;
	name: string;
	createdAt: string;
};
export const authMethods = [
	"client_secret_post",
	"client_secret_basic",
	"none",
] as const;
export type OAuthApp = {
	clientId: string;
	name: string;
	redirectUrls: string[];
	tokenEndpointAuthMethod: (typeof authMethods)[number];
	kind: "oidc" | "mcp";
};

export type CreateTokenBody = {
	name: string;
	scopes: string[];
	buckets?: string[];
	expires_at: string | null;
};
export type CreateAppBody = Pick<OAuthApp, "name" | "redirectUrls"> & {
	tokenEndpointAuthMethod?: OAuthApp["tokenEndpointAuthMethod"];
	kind?: OAuthApp["kind"];
};

export interface DeveloperApi {
	readonly signal: AbortSignal;
	listTokens(
		cursor: string | null,
		signal: AbortSignal,
	): Promise<{ tokens: PersonalApiToken[]; next: string | null }>;
	listBuckets(
		cursor: string | null,
		signal: AbortSignal,
	): Promise<{ buckets: StorageBucket[]; nextCursor: string | null }>;
	createToken(body: CreateTokenBody): Promise<{
		secret: string;
		s3?: { endpoint: string; accessKeyId: string; secretAccessKey: string };
	}>;
	revokeToken(id: string): Promise<unknown>;
	listOAuthApps(
		signal: AbortSignal,
	): Promise<{ items: OAuthApp[]; canCreate: boolean; canCreateMcp: boolean }>;
	createOAuthApp(
		body: CreateAppBody,
	): Promise<{ app: OAuthApp; clientSecret?: string }>;
	updateOAuthApp(
		input: Pick<OAuthApp, "clientId" | "redirectUrls">,
	): Promise<unknown>;
	deleteOAuthApp(clientId: string): Promise<unknown>;
	rotateOAuthAppSecret(clientId: string): Promise<{ clientSecret: string }>;
}

export const discoveryPath = "/.well-known/openid-configuration";
const discovery = z.object({
	issuer: z.url(),
	scopes_supported: z.array(z.string()),
});

export function personalTokensListOptions(client: DeveloperApi) {
	return infiniteQueryOptions({
		queryKey: ["gomtm-account", "tokens"],
		initialPageParam: null as string | null,
		queryFn: ({ pageParam, signal }) => client.listTokens(pageParam, signal),
		getNextPageParam: (page) => page.next ?? undefined,
	});
}

export function issuerDiscoveryOptions(client: DeveloperApi) {
	return queryOptions({
		queryKey: ["gomtm-account", "issuer-discovery"],
		queryFn: async ({ signal }) => {
			const lifetime = AbortSignal.any([signal, client.signal]);
			const response = await fetch(discoveryPath, { signal: lifetime });
			if (!response.ok) throw new Error("OAuth discovery unavailable");
			const data = await response.json();
			lifetime.throwIfAborted();
			return discovery.parse(data);
		},
	});
}

export function oauthAppsListOptions(client: DeveloperApi) {
	return queryOptions({
		queryKey: ["gomtm-account", "oauth-apps"],
		queryFn: ({ signal }) => client.listOAuthApps(signal),
	});
}
