import assert from "node:assert/strict";
import { createHash, scryptSync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { test } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import { DomainFacility } from "@deepseek-ai/dsh-storage-domain";
import { apply } from "../src/host.ts";

const admin = { email: "owner@example.test", password: "owner-passphrase" };
const member = { email: "member@example.test", password: "member-passphrase" };
const origin = "https://dsh.test";

function store(t) {
	const db = new DatabaseSync(":memory:");
	t.after(() => db.close());
	db.exec("CREATE TABLE users (id TEXT PRIMARY KEY, data TEXT)");
	return {
		async loadAll() {
			const users = Object.fromEntries(
				db
					.prepare("SELECT * FROM users")
					.all()
					.map(({ id, data }) => [id, JSON.parse(data)]),
			);
			return { tables: { users }, global: null };
		},
		async putRecord(table, id, data) {
			assert.equal(table, "users");
			db.prepare("INSERT OR REPLACE INTO users VALUES (?, ?)").run(
				id,
				JSON.stringify(data),
			);
		},
		async deleteRecord(table, id) {
			assert.equal(table, "users");
			db.prepare("DELETE FROM users WHERE id = ?").run(id);
		},
		async close() {},
	};
}

async function host(t, unit = store(t)) {
	const ctx = new Context();
	const routes = new Map();
	const storageDomain = new DomainFacility(
		{
			storage: { backend: { get: () => ({ kv: { open: () => unit } }) } },
			emit: ctx.emit.bind(ctx),
		},
		{ backend: "local" },
	);
	function createPeer({ principal }) {
		const controller = new AbortController();
		return {
			principal,
			signal: controller.signal,
			dispose: () => controller.abort(),
		};
	}
	const owner = createPeer({ principal: { kind: "owner" } });
	ctx.provide("storageDomain", storageDomain);
	ctx.provide("connection", {
		createPeer,
		admit: () => ({}),
		authentication: { register() {} },
	});
	ctx.provide("remoteAccess", { registerPolicy() {} });
	ctx.provide("webServer", {
		register(route) {
			routes.set(route.path, route);
			return () => routes.delete(route.path);
		},
	});
	await apply(ctx);
	t.after(() => ctx.fiber.dispose());
	async function request(action, body, cookie = "", loginId) {
		const url = new URL(`/auth/${action}`, origin);
		const route = routes.get(url.pathname);
		if (!route) return { status: 404 };
		const req = Object.assign(
			Readable.from(body ? [JSON.stringify(body)] : []),
			{
				method: body ? "POST" : "GET",
				url: url.pathname + url.search,
				headers: {
					origin,
					host: url.host,
					"content-type": "application/json",
					cookie,
					"x-mtm-login": loginId,
				},
			},
		);
		const auth = ctx.bail(
			"webserver/authorize",
			{ url, headers: req.headers },
			route.auth,
		);
		if (auth?.kind === "deny") return { status: auth.status };
		const peer = auth?.peer ?? (route.auth === "required" ? owner : undefined);
		const headers = new Headers();
		let status, text;
		await route.handler(
			req,
			{
				setHeader: (key, value) => headers.set(key, value),
				writeHead(code) {
					status = code;
				},
				end(value) {
					text = value;
				},
			},
			peer,
		);
		return {
			status,
			peer,
			cookie: headers.get("set-cookie")?.split(";", 1)[0],
			data: headers.get("content-type")?.startsWith("application/json")
				? JSON.parse(text)
				: undefined,
		};
	}
	return {
		ctx,
		request,
		state: (lookup) => ctx.bail("webserver/accounts", lookup),
	};
}

async function activate(request) {
	const { cookie } = await request("activate", admin);
	const { data } = await request("status", undefined, cookie);
	return (action, body) => request(action, body, cookie, data.user.loginId);
}

test("the sign-in redirect stays under the browser's mount", async (t) => {
	const { ctx, request } = await host(t);
	await activate(request);
	let location;
	await ctx.waterfall(
		"webserver/request",
		{ method: "GET", url: "/", headers: {} },
		{
			writeHead(status, headers) {
				assert.equal(status, 303);
				location = headers.location;
			},
			end() {},
		},
		() => assert.fail("Expected the sign-in redirect"),
	);
	for (const root of [`${origin}/`, `${origin}/ui/`])
		assert.equal(new URL(location, root).href, `${root}auth/login`);
});

test("one concurrent claimant takes the reserved identity; no secret can be read back or reused", async (t) => {
	const unit = store(t);
	const { request, state, ctx } = await host(t, unit);
	assert.deepEqual(state(), { state: "inactive" });
	const owner = await activate(request);
	const { id: ownerId } = (await owner("status")).data.user;
	assert.deepEqual(state(), { state: "active", ownerId });
	const invitation = await owner("invite", {
		email: member.email.toUpperCase(),
	});
	assert.equal(invitation.status, 200);
	const { id, code } = invitation.data;
	assert.ok(code && !JSON.stringify(await unit.loadAll()).includes(code));
	assert.equal((await owner("invite", { email: member.email })).status, 409);
	const { data } = await owner("status");
	assert.equal(data.users.length, 1);
	assert.equal(data.invites[0].id, id);
	assert.ok(!JSON.stringify(data).includes(code));
	const claim = () => request("register", { code, password: member.password });
	const results = await Promise.all([claim(), claim()]);
	assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
	const { cookie } = results.find((r) => r.status === 200);
	const status = await request("status", undefined, cookie);
	const { loginId, expiresAt } = status.data.user;
	assert.equal(status.data.user.id, id);
	assert.deepEqual(status.peer.principal, { kind: "mtmh-member", id });
	assert.ok(!status.data.users && !status.data.invites);
	const identity = { accountId: id, admin: false, loginId, expiresAt };
	assert.deepEqual(state(status.peer), { state: "active", ownerId, identity });
	assert.ok(!(await owner("status")).data.users.some((u) => "loginId" in u));
	assert.equal((await owner("revoke", { id })).status, 404);
	assert.equal((await owner("invite", { email: member.email })).status, 409);
	await ctx.fiber.dispose();
	const restarted = await host(t, unit);
	assert.deepEqual(restarted.state(loginId).identity, identity);
	assert.equal(
		(await restarted.request("register", { code, password: admin.password }))
			.status,
		400,
	);
	assert.equal((await restarted.request("login", member)).status, 200);
});

test("revocation and expiry both prevent registration", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
	const { request } = await host(t);
	const owner = await activate(request);
	const { id, code } = (await owner("invite", { email: member.email })).data;
	assert.equal((await owner("revoke", { id })).status, 200);
	const fresh = (await owner("invite", { email: member.email })).data;
	assert.equal(
		(await request("register", { code, password: member.password })).status,
		400,
	);
	t.mock.timers.setTime(fresh.expiresAt);
	assert.equal(
		(await request("register", { code: fresh.code, password: member.password }))
			.status,
		400,
	);
	assert.equal((await request("login", member)).status, 401);
});

test("only a bound login can change its own password, revoking all its devices; logout revokes one", async (t) => {
	const { request, state, ctx } = await host(t);
	const owner = await activate(request);
	const { code, id } = (await owner("invite", { email: member.email })).data;
	const a = await request("register", { code, password: member.password });
	const b = await request("login", member);
	const first = await request("status", undefined, a.cookie);
	const second = await request("status", undefined, b.cookie);
	const loginA = first.data.user.loginId;
	const loginB = second.data.user.loginId;
	const events = [];
	ctx.on("webserver/accounts-revoked", async (event) => {
		for (const login of event.loginIds)
			assert.equal(state(login).identity, undefined);
		events.push(event);
	});
	assert.equal((await request("logout", {}, b.cookie, loginA)).status, 401);
	assert.equal((await request("logout", {}, b.cookie)).status, 401);
	assert.equal(
		(await request(`manage?loginId=${loginA}`, undefined, b.cookie)).status,
		401,
	);
	assert.equal(
		(await request("status", undefined, b.cookie, loginA)).status,
		401,
	);
	assert.equal(
		(await request("invite", { email: "third@example.test" }, b.cookie, loginB))
			.status,
		403,
	);
	assert.equal((await owner("users", member)).status, 404);
	assert.equal(
		(await owner("reset", { id, password: admin.password })).status,
		404,
	);
	assert.equal(
		(
			await owner("password", {
				id,
				currentPassword: admin.password,
				password: member.password,
			})
		).status,
		400,
	);
	assert.equal((await request("logout", {}, a.cookie, loginA)).status, 200);
	assert.deepEqual(events, [
		{ accountId: id, loginIds: [loginA], disabled: false },
	]);
	assert.ok(first.peer.signal.aborted && !second.peer.signal.aborted);
	const third = await request(
		"status",
		undefined,
		(await request("login", member)).cookie,
	);
	const password = "another-passphrase";
	const change = (currentPassword) =>
		request("password", { currentPassword, password }, b.cookie, loginB);
	assert.equal((await change(admin.password)).status, 401);
	assert.equal((await change(member.password)).status, 200);
	assert.deepEqual(events[1], {
		accountId: id,
		loginIds: [loginB, third.data.user.loginId],
		disabled: false,
	});
	assert.ok(second.peer.signal.aborted && third.peer.signal.aborted);
	assert.equal((await request("login", member)).status, 401);
	assert.equal((await request("login", { ...member, password })).status, 200);
});

test("disable notifies even with no logins and re-enabling never restores a session", async (t) => {
	const { request, ctx } = await host(t);
	const owner = await activate(request);
	const { code, id } = (await owner("invite", { email: member.email })).data;
	const { cookie } = await request("register", {
		code,
		password: member.password,
	});
	const loginId = (await request("status", undefined, cookie)).data.user
		.loginId;
	const events = [];
	ctx.on("webserver/accounts-revoked", async (event) => {
		events.push(event);
	});
	for (const disabled of [true, true, false])
		assert.equal((await owner("disable", { id, disabled })).status, 200);
	assert.deepEqual(events, [
		{ accountId: id, loginIds: [loginId], disabled: true },
		{ accountId: id, loginIds: [], disabled: true },
	]);
	assert.equal((await request("status", undefined, cookie)).status, 401);
	assert.equal((await request("login", member)).status, 200);
});

test("previous owner logins get durable IDs but administrator-set member credentials never authorize", async (t) => {
	const unit = store(t);
	const salt = "0".repeat(64);
	const [ownerId, memberId] = [crypto.randomUUID(), crypto.randomUUID()];
	for (const [id, user, token] of [
		[ownerId, admin, "a"],
		[memberId, member, "b"],
	]) {
		await unit.putRecord("users", id, {
			id,
			email: user.email,
			admin: id === ownerId,
			disabled: false,
			salt,
			verifier: scryptSync(user.password, salt, 32, {
				N: 16384,
				p: 5,
				r: 8,
			}).toString("hex"),
			sessions: [
				{
					key: createHash("sha256").update(token.repeat(64)).digest("hex"),
					expires: Date.now() + 60000,
				},
			],
		});
	}
	const { request, state, ctx } = await host(t, unit);
	const cookie = `mtmh-session=${"a".repeat(64)}`;
	const { data, peer } = await request("status", undefined, cookie);
	const { loginId } = data.user;
	assert.equal(state(peer).identity.accountId, ownerId);
	assert.ok(loginId);
	assert.equal(
		(await request("status", undefined, `mtmh-session=${"b".repeat(64)}`))
			.status,
		401,
	);
	assert.equal((await request("login", member)).status, 401);
	assert.equal(
		(await request("invite", { email: member.email }, cookie, loginId)).status,
		409,
	);
	await ctx.fiber.dispose();
	const restarted = await host(t, unit);
	assert.equal(restarted.state(loginId).identity.accountId, ownerId);
	assert.equal((await restarted.request("login", admin)).status, 200);
});

test("invalid storage cannot grant native access or bind an owner", async (t) => {
	const unit = store(t);
	await unit.putRecord("users", "broken", {});
	const { ctx, state } = await host(t, unit);
	assert.deepEqual(state(), { state: "unavailable" });
	assert.deepEqual(ctx.bail("webserver/authorize", {}, "required"), {
		kind: "deny",
		status: 503,
	});
});
