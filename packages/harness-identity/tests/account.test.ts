import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { Miniflare } from "miniflare";
import type { Authority } from "../src/authority.ts";

function loadAuthority() {
	const supplied = process.env.NPM_TARBALL;
	const tarball = supplied ?? resolve(".tmp", `${crypto.randomUUID()}.tgz`);
	assert.ok(
		isAbsolute(tarball) && tarball.endsWith(".tgz"),
		"NPM_TARBALL must be an absolute .tgz path",
	);
	const read = (path: string) =>
		execFileSync("tar", ["-xOf", tarball, `package/dist/${path}`], {
			encoding: "utf8",
		});
	try {
		if (supplied === undefined)
			execFileSync("pnpm", ["pack", "--out", tarball], { stdio: "inherit" });
		const { authority } = JSON.parse(read("plugin.json"));
		return { authority, contents: read(`blobs/${authority}`) };
	} finally {
		if (supplied === undefined) rmSync(tarball, { force: true });
	}
}

const { authority, contents } = loadAuthority();
const origin = "https://workbench.example";
const site = {
	active: true,
	revision: 1,
	digest: authority,
	actions: [],
	scopes: {},
	upgrades: [],
};

function request(
	path: string,
	cookie: string,
	fields?: Record<string, string>,
) {
	return new Request(`${origin}/access${path}`, {
		headers: { origin, cookie },
		method: fields ? "POST" : "GET",
		body: fields && new URLSearchParams(fields),
	});
}

async function accounts(t: TestContext) {
	const worker = new Miniflare({
		cf: false,
		enableDevRegistry: false,
		workers: [
			{
				config: {
					name: "test",
					compatibilityDate: "2026-12-10",
					compatibilityFlags: ["nodejs_compat"],
					env: {
						AUTH: {
							type: "durable-object",
							worker: "test",
							exportName: "Authority",
						},
					},
					exports: { Authority: { type: "durable-object", storage: "sqlite" } },
					manifest: {
						mainModule: "auth.js",
						modules: { "auth.js": { type: "esm", contents } },
					},
				},
			},
		],
	});
	t.after(() => worker.dispose());
	const { AUTH } = await worker.getBindings<{
		AUTH: DurableObjectNamespace<Authority>;
	}>();
	const api = AUTH.getByName("site");
	const admin = { username: "admin", password: crypto.randomUUID() };
	const member = { username: "member", password: crypto.randomUUID() };
	const login = async (user: { username: string; password: string }) => {
		const { response } = await api.handle(request("/login", "", user), site);
		const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
		assert.ok(cookie);
		return cookie;
	};
	assert.equal(
		(await api.bootstrap(request("/claim", "", admin), "claim")).status,
		303,
	);
	const owner = await login(admin);
	assert.equal(
		(await api.handle(request("/create", owner, member), site)).response.status,
		303,
	);
	return { api, owner, member, login };
}

test("only administrators can review pending plugin settings, as plain text", async (t) => {
	const { api, owner, member, login } = await accounts(t);
	const selection = {
		...site,
		pending: [
			{
				id: "welcome",
				name: "@example/welcome",
				digest: "a".repeat(64),
				config: { greeting: "<b>Alex & Robin</b>" },
			},
		],
	};
	const review = async (cookie: string) =>
		(await api.handle(request("", cookie), selection)).response.text();
	for (const cookie of ["", await login(member)])
		assert.doesNotMatch(await review(cookie), /@example\/welcome|Alex/);
	const page = await review(owner);
	assert.match(page, /@example\/welcome/);
	assert.match(page, /&lt;b&gt;Alex &amp; Robin&lt;\/b&gt;/);
	assert.doesNotMatch(page, /<b>Alex/);
});

test("a display name belongs to the signed-in account and never replaces its login name", async (t) => {
	const { api, owner, member, login } = await accounts(t);
	const cookie = await login(member);
	const displayName = "Alex & Robin";
	const saved = await api.handle(
		request("/profile", cookie, { displayName }),
		site,
	);
	assert.equal(saved.response.status, 303);
	const page = async (cookie: string) =>
		(await api.handle(request("", cookie), site)).response.text();
	assert.match(await page(await login(member)), /<h1>Alex &amp; Robin<\/h1>/);
	assert.match(await page(owner), /<h1>admin<\/h1>/);
});

test("changing password requires the current password and signs out only the member's other devices", async (t) => {
	const { api, owner, member, login } = await accounts(t);
	const here = await login(member);
	const other = await login(member);
	const grant = (cookie: string) => api.authenticate(request("", cookie));
	const before = await grant(here);
	assert.ok(before);
	const newPassword = crypto.randomUUID();
	const change = (currentPassword: string) =>
		api.handle(
			request("/password", here, { currentPassword, newPassword }),
			site,
		);
	assert.equal((await change(crypto.randomUUID())).response.status, 400);
	assert.ok(await grant(other));
	const result = await change(member.password);
	assert.equal(result.response.status, 303);
	assert.equal(result.revoked, before.space);
	assert.equal(
		await api.valid(before.space, before.generation, before.session),
		false,
	);
	assert.equal((await grant(here))?.space, before.space);
	assert.equal(await grant(other), null);
	assert.ok((await grant(owner))?.manage);
	assert.equal(
		(
			await api.handle(request("/login", "", member), site)
		).response.headers.has("set-cookie"),
		false,
	);
	assert.equal(
		(await grant(await login({ ...member, password: newPassword })))?.space,
		before.space,
	);
});
