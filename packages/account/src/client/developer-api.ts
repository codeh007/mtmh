import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import type { Requests } from "./requests.js";

const token = z.object({
	id: z.string(),
	name: z.string(),
	prefix: z.string(),
	created_at: z.string(),
	last_used_at: z.string().nullable(),
	revoked_at: z.string().nullable(),
	scopes: z.array(z.string()),
	expires_at: z.string().nullable(),
});
const bucket = z.object({
	id: z.string(),
	name: z.string(),
	createdAt: z.string(),
});
const tokens = z.object({
	tokens: z.array(token),
	next: z.string().nullable(),
});
const buckets = z.object({
	buckets: z.array(bucket),
	nextCursor: z.string().nullable(),
});
const issuedToken = z.object({
	secret: z.string(),
	s3: z
		.object({
			endpoint: z.string(),
			accessKeyId: z.string(),
			secretAccessKey: z.string(),
		})
		.optional(),
});
export type PersonalApiToken = z.infer<typeof token>;
export type StorageBucket = z.infer<typeof bucket>;

export const authMethods = [
	"client_secret_post",
	"client_secret_basic",
	"none",
] as const;
const app = z.object({
	clientId: z.string(),
	name: z.string(),
	redirectUrls: z.array(z.string()),
	tokenEndpointAuthMethod: z.enum(authMethods),
	kind: z.enum(["oidc", "mcp"]),
});
const apps = z.object({
	items: z.array(app),
	canCreate: z.boolean(),
	canCreateMcp: z.boolean(),
});
const registered = z.object({ app, clientSecret: z.string().optional() });
const rotated = z.object({ clientSecret: z.string() });
const removed = z.object({ ok: z.literal(true) });
export type OAuthApp = z.infer<typeof app>;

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

const tokensPath = "/api/account/tokens";
const appsPath = "/api/identity/oauth-apps";
const appPath = (id: string) => `${appsPath}/${encodeURIComponent(id)}`;
const page = (cursor: string | null) =>
	cursor === null ? "" : `?${new URLSearchParams({ cursor })}`;

export function createDeveloperApi({ request, signal }: Requests) {
	return {
		signal,
		listTokens: (cursor: string | null, signal: AbortSignal) =>
			request(tokensPath + page(cursor), tokens, { signal }),
		listBuckets: (cursor: string | null, signal: AbortSignal) =>
			request(`/api/files/buckets${page(cursor)}`, buckets, { signal }),
		createToken: (body: CreateTokenBody) =>
			request(tokensPath, issuedToken, { method: "POST", body }),
		revokeToken: (id: string) =>
			request(`${tokensPath}/${encodeURIComponent(id)}`, token, {
				method: "DELETE",
			}),
		listOAuthApps: (signal: AbortSignal) => request(appsPath, apps, { signal }),
		createOAuthApp: (body: CreateAppBody) =>
			request(appsPath, registered, { method: "POST", body }),
		updateOAuthApp: ({
			clientId,
			redirectUrls,
		}: Pick<OAuthApp, "clientId" | "redirectUrls">) =>
			request(appPath(clientId), app, {
				method: "PUT",
				body: { redirectUrls },
			}),
		deleteOAuthApp: (clientId: string) =>
			request(appPath(clientId), removed, { method: "DELETE" }),
		rotateOAuthAppSecret: (clientId: string) =>
			request(`${appPath(clientId)}/rotate-secret`, rotated, {
				method: "POST",
			}),
	};
}

export type DeveloperApi = ReturnType<typeof createDeveloperApi>;

export const discoveryPath = "/.well-known/openid-configuration";
const discovery = z.object({
	issuer: z.url(),
	scopes_supported: z.array(z.string()),
});

async function metadata(
	path: typeof discoveryPath | "/openapi.json",
	client: DeveloperApi,
	signal: AbortSignal,
) {
	const lifetime = AbortSignal.any([signal, client.signal]);
	lifetime.throwIfAborted();
	const response = await fetch(path, {
		credentials: "omit",
		mode: "same-origin",
		redirect: "error",
		signal: lifetime,
	});
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const data = await response.json();
	lifetime.throwIfAborted();
	return data;
}

export function tokenScopesOptions(client: DeveloperApi) {
	return queryOptions({
		queryKey: ["gomtm-account", "token-scopes"],
		staleTime: Infinity,
		queryFn: async ({ signal }) => {
			const document = await metadata("/openapi.json", client, signal);
			const content = document?.paths?.[tokensPath]?.post?.requestBody?.content;
			const scopes = content?.["application/json"]?.schema?.properties?.scopes;
			return z.array(z.string()).min(1).parse(scopes?.items?.enum);
		},
	});
}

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
		queryFn: async ({ signal }) =>
			discovery.parse(await metadata(discoveryPath, client, signal)),
	});
}

export function oauthAppsListOptions(client: DeveloperApi) {
	return queryOptions({
		queryKey: ["gomtm-account", "oauth-apps"],
		queryFn: ({ signal }) => client.listOAuthApps(signal),
	});
}
