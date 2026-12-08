import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
	connectionBasePath,
	connectionCallbackPath,
	connectionIdSchema,
	connectionProxyErrorCodes,
	connectionRoutes,
	connectionSchemas,
	createConnectionsServer,
	ownerIdSchema,
} from "mtmh-connections/server";

const now = 1_800_000_000_000;
const callbackUrl = `https://host.example${connectionCallbackPath}`;
const createdAt = "2026-12-08T00:00:00+00:00";
const session = { sessionId: "fixture-session", provider: "github" };
const rotating = {
	accessToken: "fixture-access",
	refreshToken: "fixture-refresh",
	clientId: "fixture-client",
	expiresAt: now + 1_000,
	refreshExpiresAt: now + 60_000,
	generation: crypto.randomUUID(),
};
const replacement = {
	access_token: "fixture-rotated-access",
	refresh_token: "fixture-rotated-refresh",
	expires_in: 28_800,
	refresh_token_expires_in: 15_897_600,
};

function fixture(handle) {
	const ref = {
		ownerId: ownerIdSchema.parse(crypto.randomUUID()),
		connectionId: connectionIdSchema.parse(crypto.randomUUID()),
	};
	const state = {
		app: {
			client_id: "fixture-client",
			client_secret: "fixture-placeholder",
			slug: "fixture-app",
		},
		account: null,
		clock: now,
	};
	const row = () => ({
		id: ref.connectionId,
		provider: state.account.provider,
		display_name: state.account.display_name,
		external_id: state.account.external_id,
		created_at: createdAt,
	});
	const matches = (candidate) =>
		candidate.ownerId === ref.ownerId &&
		candidate.connectionId.toLowerCase() === ref.connectionId;
	const store = {
		async list(ownerId) {
			return ownerId === ref.ownerId && state.account ? [row()] : [];
		},
		async get(candidate) {
			return matches(candidate) && state.account ? row() : null;
		},
		async readCredential(candidate) {
			return matches(candidate) ? state.account : null;
		},
		async upsert(ownerId, account) {
			assert.equal(ownerId, ref.ownerId);
			state.account = account;
			return ref.connectionId;
		},
		async delete(candidate) {
			if (!matches(candidate)) return null;
			const previous = state.account;
			state.account = null;
			return previous;
		},
		async compareAndSwapCredential(candidate, generation, credential) {
			if (
				!matches(candidate) ||
				state.account?.credential.generation !== generation
			)
				return false;
			state.account = { ...state.account, credential };
			return true;
		},
	};
	let refresh;
	const server = createConnectionsServer({
		store,
		callbackUrl,
		upstreamHeader: "x-fixture-upstream",
		now: () => state.clock,
		readGitHubApp: async () => state.app,
		coordinateRefresh(candidate) {
			refresh ??= server.refresh(candidate).finally(() => {
				refresh = undefined;
			});
			return refresh;
		},
		async fetch(input, init) {
			assert.ok(handle, "Unexpected GitHub request");
			return handle(new Request(input, init));
		},
	});
	return { ref, state, server, store };
}

async function flowInput(server, ownerId) {
	const { url, ticket } = await server.authorize(session);
	const authorization = new URL(url);
	return {
		authorization,
		flow: {
			...session,
			ownerId,
			ticket,
			state: authorization.searchParams.get("state"),
			code: "fixture-code",
		},
	};
}

const target = (ref) =>
	new Request(
		`https://host.example${connectionBasePath}/${ref.connectionId}/proxy/user`,
	);

for (const kind of ["permanent", "rotating"]) {
	test(`authorizes and lists an owner's ${kind} GitHub connection`, async () => {
		let challenge;
		const { ref, server, state } = fixture(async (request) => {
			if (request.url === "https://github.com/login/oauth/access_token") {
				const body = await request.formData();
				assert.equal(body.get("redirect_uri"), callbackUrl);
				assert.equal(body.get("code"), "fixture-code");
				assert.equal(body.get("client_id"), state.app.client_id);
				assert.equal(body.get("client_secret"), state.app.client_secret);
				assert.equal(body.has("slug"), false);
				assert.equal(
					createHash("sha256")
						.update(body.get("code_verifier"))
						.digest("base64url"),
					challenge,
				);
				return Response.json(
					kind === "permanent"
						? { access_token: "fixture-access" }
						: replacement,
				);
			}
			assert.equal(request.url, "https://api.github.com/user");
			assert.equal(
				request.headers.get("authorization"),
				`Bearer ${kind === "permanent" ? "fixture-access" : replacement.access_token}`,
			);
			return Response.json({ id: 42, login: "octocat" });
		});
		const { authorization, flow } = await flowInput(server, ref.ownerId);
		challenge = authorization.searchParams.get("code_challenge");
		assert.equal(
			authorization.searchParams.get("code_challenge_method"),
			"S256",
		);
		assert.equal(authorization.searchParams.get("scope"), "offline_access");
		let consumptions = 0;
		assert.deepEqual(await server.callback(flow, () => consumptions++), {
			connectionId: ref.connectionId,
		});
		assert.equal(consumptions, 1);
		const expected = {
			id: ref.connectionId,
			provider: "github",
			external_id: "42",
			display_name: "octocat",
			created_at: createdAt,
		};
		assert.deepEqual(await server.list(ref.ownerId), {
			connections: [expected],
			next: null,
		});
		assert.deepEqual(await server.get(ref), {
			...expected,
			manageUrl: "https://github.com/apps/fixture-app/installations/new",
		});
		assert.equal(
			state.account.credential.accessToken,
			kind === "permanent" ? "fixture-access" : replacement.access_token,
		);
	});
}

test("a stale, expired, or other-session callback leaves the ticket available", async () => {
	const { ref, server, state } = fixture();
	const { flow: old } = await flowInput(server, ref.ownerId);
	const { flow } = await flowInput(server, ref.ownerId);
	let consumptions = 0;
	const consume = () => consumptions++;
	assert.deepEqual(
		await server.callback({ ...flow, state: old.state }, consume),
		{ code: "connection_state_invalid", status: 400 },
	);
	assert.deepEqual(
		await server.callback({ ...flow, sessionId: "other-session" }, consume),
		{ code: "connection_state_invalid", status: 400 },
	);
	state.clock += 600_001;
	assert.deepEqual(await server.callback(flow, consume), {
		code: "connection_state_invalid",
		status: 400,
	});
	assert.equal(consumptions, 0);
});

test("a partial GitHub token response consumes the valid ticket and saves no connection", async () => {
	const { ref, server, state } = fixture((request) => {
		assert.equal(request.url, "https://github.com/login/oauth/access_token");
		return Response.json({ access_token: "fixture-access", expires_in: 1 });
	});
	const { flow } = await flowInput(server, ref.ownerId);
	let consumed = false;
	assert.deepEqual(
		await server.callback(flow, () => {
			consumed = true;
		}),
		{ code: "github_authorization_failed", status: 502 },
	);
	assert.equal(consumed, true);
	assert.equal(state.account, null);
});

test("changing the App during exchange revokes the issued token and saves no connection", async () => {
	let revoked = false;
	const { ref, server, state } = fixture(async (request) => {
		if (request.url === "https://github.com/login/oauth/access_token")
			return Response.json(replacement);
		if (request.url === "https://api.github.com/user") {
			state.app = { ...state.app, client_id: "replacement-client" };
			return Response.json({ id: 42, login: "octocat" });
		}
		assert.equal(
			request.url,
			"https://api.github.com/applications/fixture-client/token",
		);
		assert.equal(request.method, "DELETE");
		assert.deepEqual(await request.json(), {
			access_token: replacement.access_token,
		});
		revoked = true;
		return new Response(null, { status: 204 });
	});
	const { flow } = await flowInput(server, ref.ownerId);
	assert.deepEqual(await server.callback(flow, () => {}), {
		code: "connection_state_invalid",
		status: 400,
	});
	assert.equal(revoked, true);
	assert.equal(state.account, null);
});

test("concurrent GETs use the coordinated rotation after the store loses the write response", async () => {
	let exchanges = 0;
	const sent = [];
	const ready = Promise.withResolvers();
	const firstExchange = Promise.withResolvers();
	const { ref, server, store, state } = fixture(async (request) => {
		if (request.url === "https://github.com/login/oauth/access_token") {
			exchanges++;
			assert.equal(
				(await request.formData()).get("refresh_token"),
				rotating.refreshToken,
			);
			await ready.promise;
			return Response.json(replacement);
		}
		assert.equal(request.url, "https://api.github.com/user");
		sent.push(request.headers.get("authorization"));
		return Response.json({ login: "octocat" });
	});
	await store.upsert(ref.ownerId, { provider: "github", credential: rotating });
	const save = store.compareAndSwapCredential;
	let writes = 0;
	store.compareAndSwapCredential = async (...args) => {
		writes++;
		assert.equal(await save(...args), true);
		throw new Error("Write response lost");
	};
	const read = store.readCredential;
	let reads = 0;
	store.readCredential = async (...args) => {
		if (++reads === 3) firstExchange.resolve();
		return read(...args);
	};
	const requests = [
		server.proxy(ref, target(ref)),
		server.proxy(ref, target(ref)),
	];
	await firstExchange.promise;
	ready.resolve();
	assert.deepEqual(
		(await Promise.all(requests)).map((response) => response.status),
		[200, 200],
	);
	assert.equal(exchanges, 1);
	assert.equal(writes, 1);
	assert.deepEqual(sent, Array(2).fill(`Bearer ${replacement.access_token}`));
	assert.equal(
		state.account.credential.refreshToken,
		replacement.refresh_token,
	);
});

test("the proxy retries an upstream 401 with the winning token and filters response headers", async () => {
	const sent = [];
	const { ref, server, store, state } = fixture((request) => {
		assert.equal(request.url, "https://api.github.com/user");
		assert.equal(request.headers.get("cookie"), null);
		assert.equal(
			request.headers.get("accept"),
			"application/vnd.github.raw+json",
		);
		sent.push(request.headers.get("authorization"));
		if (sent.length === 1) {
			state.account.credential = {
				...rotating,
				accessToken: "winning-token",
				generation: crypto.randomUUID(),
			};
			return Response.json({}, { status: 401 });
		}
		return new Response("raw", {
			status: 404,
			headers: { "set-cookie": "drop=1", etag: '"fixture"' },
		});
	});
	await store.upsert(ref.ownerId, {
		provider: "github",
		credential: { ...rotating, expiresAt: now + 120_000 },
	});
	const request = new Request(target(ref), {
		headers: {
			accept: "application/vnd.github.raw+json",
			cookie: "host=fixture",
		},
	});
	const response = await server.proxy(ref, request);
	assert.equal(response.status, 404);
	assert.equal(await response.text(), "raw");
	assert.equal(response.headers.get("set-cookie"), null);
	assert.equal(response.headers.get("etag"), '"fixture"');
	assert.equal(response.headers.get("x-fixture-upstream"), "github");
	assert.deepEqual(sent, [
		`Bearer ${rotating.accessToken}`,
		"Bearer winning-token",
	]);
});

test("the proxy declares the forbidden error it returns for unsupported destinations", async () => {
	const { ref, server } = fixture();
	const request = new Request(target(ref), {
		headers: { "sec-fetch-dest": "script" },
	});
	const response = await server.proxy(ref, request);
	assert.equal(response.status, 403);
	const body = await response.json();
	assert.deepEqual(body, { code: "forbidden" });
	assert.ok(connectionProxyErrorCodes.includes(body.code));
});

test("the callback contract declares a 303 redirect with a Location header", () => {
	assert.deepEqual(connectionRoutes.callback.redirect, {
		status: 303,
		header: "Location",
	});
});

test("disconnect removes the owner row even when GitHub refuses revocation", async () => {
	let revocations = 0;
	const { ref, server, store, state } = fixture(async (request) => {
		assert.equal(request.method, "DELETE");
		assert.equal(
			request.url,
			"https://api.github.com/applications/fixture-client/token",
		);
		assert.deepEqual(await request.json(), {
			access_token: rotating.accessToken,
		});
		assert.equal(state.account, null);
		revocations++;
		return new Response(null, { status: 502 });
	});
	await store.upsert(ref.ownerId, { provider: "github", credential: rotating });
	const other = { ...ref, ownerId: ownerIdSchema.parse(crypto.randomUUID()) };
	assert.deepEqual(await server.disconnect(other), {
		code: "connection_not_found",
		status: 404,
	});
	assert.deepEqual(await server.disconnect(ref), { status: 204 });
	assert.equal(revocations, 1);
	assert.equal(state.account, null);
});

test("list limits the page and passes a parsed next cursor back to owner storage", async () => {
	const { ref, server, store } = fixture();
	const records = Array.from({ length: 51 }, () => ({
		id: crypto.randomUUID(),
		provider: "github",
		external_id: "42",
		display_name: "octocat",
		created_at: createdAt,
	}));
	store.list = async (ownerId, cursor) => {
		assert.equal(ownerId, ref.ownerId);
		if (!cursor) return records;
		assert.deepEqual(cursor, [createdAt, records[49].id]);
		return records.slice(50);
	};
	const first = await server.list(ref.ownerId);
	assert.deepEqual(first.connections, records.slice(0, 50));
	const { cursor } = connectionSchemas.listQuery.parse({ cursor: first.next });
	assert.deepEqual(await server.list(ref.ownerId, cursor), {
		connections: records.slice(50),
		next: null,
	});

	records[49].created_at = "not-an-iso-timestamp";
	await assert.rejects(server.list(ref.ownerId), { name: "ZodError" });
});
