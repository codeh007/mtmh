import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
	type ConnectionCursor,
	type ConnectionProvider,
	type ConnectionRecord,
	type ConnectionRef,
	connectionBasePath,
	connectionFlowMaxAgeSeconds,
	connectionIdSchema,
	connectionRoutes,
	connectionSchemas,
	type OwnerId,
} from "./connection-contract.js";
import {
	createGitHubProvider,
	type GitHubApp,
	type GitHubCredential,
	githubCredentialSchema,
	isRotatingCredential,
	type RotatingCredential,
} from "./github.js";

export * from "./connection-contract.js";
export {
	type GitHubApp,
	type GitHubCredential,
	githubCredentialSchema,
	type RotatingCredential,
} from "./github.js";

type OAuthSession = { sessionId: string; provider: ConnectionProvider };
export type ConnectionCallback = OAuthSession & {
	ownerId: OwnerId;
	ticket?: string;
	state?: string;
	code?: string;
	error?: string;
};
export type NewConnection = {
	provider: ConnectionProvider;
	external_id: string;
	display_name: string;
	credential: GitHubCredential;
};
type StoredCredential = { provider: unknown; credential: unknown };
export type ConnectionsStore = {
	list(
		ownerId: OwnerId,
		cursor: ConnectionCursor | undefined,
	): Promise<ConnectionRecord[]>;
	get(ref: ConnectionRef): Promise<ConnectionRecord | null>;
	readCredential(ref: ConnectionRef): Promise<StoredCredential | null>;
	upsert(ownerId: OwnerId, account: NewConnection): Promise<string>;
	delete(ref: ConnectionRef): Promise<StoredCredential | null>;
	compareAndSwapCredential(
		ref: ConnectionRef,
		generation: string,
		credential: RotatingCredential,
	): Promise<boolean>;
};
export type RefreshResult =
	| { accessToken: string }
	| { code: "connection_not_found"; status: 404 }
	| { code: "connection_reauthorization_required"; status: 409 }
	| { code: "dependency_failed" | "github_unavailable"; status: 502 }
	| { code: "github_timeout"; status: 504 };
export type ConnectionsServerDependencies = {
	store: ConnectionsStore;
	readGitHubApp(): Promise<GitHubApp | null>;
	coordinateRefresh(ref: ConnectionRef): Promise<RefreshResult>;
	callbackUrl: string;
	fetch?: typeof globalThis.fetch;
	now?: () => number;
	userAgent?: string;
	upstreamHeader?: string;
};

const missing = { code: "connection_not_found", status: 404 } as const;
const dependencyFailed = { code: "dependency_failed", status: 502 } as const;
const reauthorization = {
	code: "connection_reauthorization_required",
	status: 409,
} as const;
const invalidState = { code: "connection_state_invalid", status: 400 } as const;
const appMissing = { code: "github_app_not_configured", status: 503 } as const;
const refuse = (code: string, status: number) =>
	Response.json({ code }, { status });
const responseHeaders = [
	"content-type",
	"etag",
	"link",
	"location",
	"x-ratelimit-remaining",
	"x-ratelimit-reset",
];
const githubConnection = z.object({
	provider: z.literal("github"),
	credential: githubCredentialSchema,
});
const flowState = (
	{ sessionId, provider }: OAuthSession,
	ticket: string,
	clientId: string,
) =>
	createHmac("sha256", sessionId)
		.update(JSON.stringify([ticket, provider, clientId]))
		.digest("hex");
const sameState = (expected: string, received: string) => {
	const [a, b] = [expected, received].map((value) =>
		new TextEncoder().encode(value),
	);
	return a.byteLength === b.byteLength && timingSafeEqual(a, b);
};

export function createConnectionsServer({
	store,
	readGitHubApp,
	coordinateRefresh,
	callbackUrl,
	fetch = (...args) => globalThis.fetch(...args),
	now = Date.now,
	userAgent = "mtmh-connections",
	upstreamHeader = "x-connection-upstream",
}: ConnectionsServerDependencies) {
	const github = createGitHubProvider({ callbackUrl, fetch, now, userAgent });
	const refreshDue = (expiresAt: number) => expiresAt <= now() + 60_000;
	const readCredential = async (ref: ConnectionRef) => {
		const stored = await store.readCredential(ref);
		return stored ? githubConnection.parse(stored).credential : null;
	};
	const revoke = (app: GitHubApp, credential: GitHubCredential) =>
		github
			.revoke(app, credential)
			.catch(() => console.warn("github_revocation_failed"));

	return {
		async list(ownerId: OwnerId, cursor?: ConnectionCursor) {
			const found = await store.list(ownerId, cursor);
			const last = found[49];
			const next = found.length > 50 ? `${last.created_at}_${last.id}` : null;
			if (next !== null) connectionSchemas.listQuery.parse({ cursor: next });
			return connectionRoutes.list.response.parse({
				connections: found.slice(0, 50),
				next,
			});
		},
		async get(ref: ConnectionRef) {
			const row = await store.get(ref);
			if (!row) return missing;
			const app = await readGitHubApp();
			return connectionRoutes.get.response.parse({
				...row,
				manageUrl: app
					? `https://github.com/apps/${encodeURIComponent(app.slug)}/installations/new`
					: null,
			});
		},
		async authorize(session: OAuthSession) {
			const app = await readGitHubApp();
			if (!app) return appMissing;
			const verifier = randomBytes(32).toString("hex");
			const ticket = `${now()}.${verifier}`;
			const state = flowState(session, ticket, app.client_id);
			return { url: github.authorize(app.client_id, state, verifier), ticket };
		},
		async callback(flow: ConnectionCallback, consumeTicket: () => void) {
			const { ownerId, provider, ticket = "", state = "", code, error } = flow;
			const [, timestamp, verifier] =
				/^(\d{13})\.([a-f0-9]{64})$/.exec(ticket) ?? [];
			const age = now() - Number(timestamp);
			if (!verifier || age > connectionFlowMaxAgeSeconds * 1_000 || age < 0)
				return invalidState;
			const app = await readGitHubApp();
			if (!app) return appMissing;
			if (!sameState(flowState(flow, ticket, app.client_id), state))
				return invalidState;
			consumeTicket();
			if (!code || error)
				return { code: "github_authorization_failed", status: 400 } as const;
			const account = await github.exchange(app, code, verifier).catch(() => {
				console.error("github_exchange_failed");
				return { error: "github_unavailable" } as const;
			});
			if ("error" in account)
				return { code: account.error, status: 502 } as const;
			const activeApp = await readGitHubApp();
			if (activeApp?.client_id !== app.client_id) {
				await revoke(app, account.credential);
				return invalidState;
			}
			return {
				connectionId: connectionIdSchema.parse(
					await store.upsert(ownerId, { provider, ...account }),
				),
			};
		},
		async refresh(ref: ConnectionRef): Promise<RefreshResult> {
			const current = await readCredential(ref);
			if (!current) return missing;
			const access = { accessToken: current.accessToken };
			if (!isRotatingCredential(current) || !refreshDue(current.expiresAt))
				return access;
			if (current.refreshExpiresAt <= now())
				return current.expiresAt > now() ? access : reauthorization;

			const app = await readGitHubApp();
			if (!app)
				return current.expiresAt > now()
					? access
					: { code: "github_unavailable", status: 502 };
			if (app.client_id !== current.clientId)
				return current.expiresAt > now() ? access : reauthorization;
			const rotated = await github.refresh(app, current);
			if ("code" in rotated) return rotated;

			const { credential } = rotated;
			for (let attempt = 0; attempt < 2; attempt++) {
				if (
					await store
						.compareAndSwapCredential(ref, current.generation, credential)
						.catch(() => false)
				)
					return { accessToken: credential.accessToken };

				const stored = await readCredential(ref).catch(() => undefined);
				const generation =
					stored && isRotatingCredential(stored)
						? stored.generation
						: undefined;
				if (generation === credential.generation)
					return { accessToken: credential.accessToken };
				if (stored === undefined || generation === current.generation) continue;
				if (stored?.accessToken !== credential.accessToken)
					await revoke(app, credential);
				return stored ? dependencyFailed : missing;
			}
			return dependencyFailed;
		},
		async proxy(ref: ConnectionRef, request: Request) {
			const destination = request.headers.get("Sec-Fetch-Dest");
			if (
				request.headers.has("Service-Worker") ||
				(destination && destination !== "empty" && destination !== "document")
			)
				return refuse("forbidden", 403);
			const url = new URL(request.url);
			url.hash = "";
			const prefix = `${url.origin}${connectionBasePath}/${ref.connectionId}/proxy/`;
			if (request.method !== "GET" || !url.href.startsWith(prefix))
				return refuse("invalid_request", 400);
			const suffix = url.href.slice(prefix.length);

			const credential = await readCredential(ref);
			if (!credential) return refuse(missing.code, missing.status);
			const token =
				isRotatingCredential(credential) && refreshDue(credential.expiresAt)
					? await coordinateRefresh(ref)
					: credential;
			if ("code" in token) return refuse(token.code, token.status);

			let accessToken = token.accessToken;
			let upstream: Response;
			for (let attempt = 0; ; attempt++) {
				const controller = new AbortController();
				const timer = setTimeout(() => controller.abort(), 10_000);
				try {
					upstream = await fetch(`${github.api}/${suffix}`, {
						headers: {
							...github.headers,
							Accept: request.headers.get("Accept") ?? github.headers.Accept,
							Authorization: `Bearer ${accessToken}`,
						},
						redirect: "manual",
						signal: AbortSignal.any([controller.signal, request.signal]),
					});
				} catch {
					return controller.signal.aborted
						? refuse("github_timeout", 504)
						: refuse("github_unavailable", 502);
				} finally {
					clearTimeout(timer);
				}
				if (upstream.status !== 401) break;
				controller.abort();
				if (attempt > 0 || !isRotatingCredential(credential))
					return refuse(reauthorization.code, reauthorization.status);
				const replacement = await readCredential(ref);
				if (
					!replacement ||
					!isRotatingCredential(replacement) ||
					replacement.generation === credential.generation ||
					replacement.accessToken === accessToken
				)
					return refuse(reauthorization.code, reauthorization.status);
				accessToken = replacement.accessToken;
			}
			const headers = new Headers({
				"Content-Security-Policy":
					"sandbox; default-src 'none'; frame-ancestors 'none'",
				"Cross-Origin-Resource-Policy": "same-origin",
				"Referrer-Policy": "no-referrer",
				"X-Content-Type-Options": "nosniff",
				[upstreamHeader]: "github",
			});
			for (const name of responseHeaders) {
				const value = upstream.headers.get(name);
				if (value !== null) headers.set(name, value);
			}
			return new Response(upstream.body, { status: upstream.status, headers });
		},
		async disconnect(ref: ConnectionRef) {
			const removed = await store.delete(ref);
			if (!removed) return missing;
			try {
				const app = await readGitHubApp();
				if (app) await revoke(app, githubConnection.parse(removed).credential);
			} catch {
				console.warn("github_revocation_failed");
			}
			return { status: 204 } as const;
		},
	};
}
