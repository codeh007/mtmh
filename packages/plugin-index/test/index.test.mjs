import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import WebServer from "@deepseek-ai/dsh-host-webserver";
import Storage from "@deepseek-ai/dsh-storage";
import * as Domain from "@deepseek-ai/dsh-storage-domain";
import * as Json from "@deepseek-ai/dsh-storage-json";
import * as publisher from "../dist/host.js";

const entry = {
	name: "@tools/review",
	icon: "icons/review.png",
	metadata: { category: "tools", labels: ["code"], sortKeys: { users: 0 } },
	versions: [
		{ version: "1.0.0", publishTimestamp: 1, source: { type: "npm" } },
		{
			version: "2.0.0",
			publishTimestamp: 2,
			source: { type: "npm", registry: "https://npm.example" },
		},
	],
};
const index = {
	format: 1,
	title: "Reviewed",
	metadata: {
		categories: { tools: { title: "Tools" }, other: { title: "Other" } },
		labels: { code: { title: "Code" }, media: { title: "Media" } },
		sortKeys: { users: { title: "Users", order: "desc" } },
	},
	plugins: [entry],
	internal: "not public",
};

async function serve(t, mount) {
	const root = mkdtempDisposableSync(join(tmpdir(), "team-index-"));
	const ctx = new Context();
	t.after(async () => {
		await ctx.fiber.dispose();
		root.remove();
	});
	await ctx.use(Storage);
	await ctx.use(Json, { root: root.path });
	await ctx.use(Domain, { backend: "json" });
	await ctx.use(WebServer, { host: "127.0.0.1", port: 0 });
	const origin = ctx.webServer.getOrigin();
	const browserOrigin = mount ? `https://${new URL(origin).host}` : origin;
	if (mount)
		ctx.provide("webApp", { getAdvertisedUrl: () => browserOrigin + mount });
	const admitted = Promise.withResolvers();
	ctx.on("webserver/authorize", ({ headers, signal }, policy) => {
		if (policy === "anonymous") return;
		const kind = headers["x-test-role"];
		if (kind === "owner") admitted.resolve();
		return kind
			? { kind: "allow", peer: { principal: { kind }, signal } }
			: { kind: "deny", status: 401 };
	});
	const plugin = ctx.use(publisher);
	await plugin;
	const url = `${origin}/indexes/team/index.json`;
	function request(body, role = "owner", from = browserOrigin) {
		return fetch(`${origin}/indexes/team/manage`, {
			method: body ? "POST" : "GET",
			headers: {
				"x-test-role": role,
				"content-type": "application/json",
				...(body && { origin: from }),
			},
			body: body?.[Symbol.asyncIterator] ? body : JSON.stringify(body),
			duplex: "half",
		});
	}
	return {
		request,
		firstAdmission: admitted.promise,
		command: (action, revision, draft) => request({ action, revision, draft }),
		url,
		async restart() {
			await plugin.dispose();
			assert.equal((await fetch(url)).status, 404);
			await ctx.use(publisher);
		},
	};
}

test("only the owner can read or change the private draft", async (t) => {
	const { request, command, url } = await serve(t);
	assert.equal((await command("save", 0, "private")).status, 200);
	assert.equal((await request(undefined, "")).status, 401);
	assert.equal((await request(undefined, "user")).status, 403);
	assert.equal(
		(await request({ action: "save", draft: "replaced", revision: 1 }, "user"))
			.status,
		403,
	);
	assert.equal((await (await request()).json()).draft, "private");
	assert.equal((await fetch(url)).status, 404);
});

test("a save cannot start after the index restarts during upload", async (t) => {
	const { request, restart, command, firstAdmission } = await serve(t);
	async function* upload() {
		yield '{"action":"save","revision":0,';
		await firstAdmission;
		await restart();
		yield '"draft":"retired"}';
	}
	assert.equal((await request(upload())).status, 503);
	assert.equal((await command("save", 0, "current")).status, 200);
	assert.equal((await (await request()).json()).draft, "current");
});

test("an HTTPS proxy mount is preserved in the public index URL and relative icons", async (t) => {
	const { request, command, url } = await serve(t, "/ui/");
	const published = `https://${new URL(url).host}/ui/indexes/team/index.json`;
	assert.equal((await (await request()).json()).url, published);
	await command("save", 0, JSON.stringify(index));
	const publish = { action: "publish", revision: 1 };
	assert.equal(
		(await request(publish, "owner", "https://other.test")).status,
		400,
	);
	assert.equal((await (await request(publish)).json()).url, published);
	const live = await (await fetch(url)).json();
	assert.equal(live.plugins[0].icon, new URL(entry.icon, published).href);
});

test("locking keeps only the published snapshot visible; withdrawal keeps the newer draft", async (t) => {
	const { request, command, url, restart } = await serve(t);
	await command("save", 0, JSON.stringify(index));
	assert.equal((await (await command("publish", 1)).json()).url, url);
	await command("save", 2, "unfinished");
	await command("lock", 3);
	await restart();
	for (const action of ["publish", "save", "withdraw"]) {
		assert.equal(
			(await command(action, 4, action === "save" ? "replace" : undefined))
				.status,
			403,
		);
	}
	const live = await (await fetch(url)).json();
	assert.equal(live.internal, undefined);
	assert.equal(live.plugins[0].versions.length, 2);
	assert.equal(live.plugins[0].icon, new URL(entry.icon, url).href);
	assert.equal((await fetch(url, { method: "HEAD" })).status, 200);
	assert.equal((await fetch(`${url}?draft=1`)).status, 400);
	assert.equal((await command("unlock", 4)).status, 200);
	assert.equal((await command("withdraw", 5)).status, 200);
	assert.equal((await fetch(url)).status, 404);
	assert.deepEqual(await (await request()).json(), {
		revision: 6,
		draft: "unfinished",
		published: null,
		locked: false,
		url,
	});
});

test("competing saves serialize; invalid and oversized publications cannot replace a live revision", async (t) => {
	const { command, url } = await serve(t);
	const save = () => command("save", 0, JSON.stringify(index));
	const results = await Promise.all([save(), save()]);
	assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
	assert.equal((await command("publish", 1)).status, 200);
	const live = await (await fetch(url)).text();
	assert.equal((await command("save", 2, "字".repeat(90_000))).status, 413);
	const sensitive = {
		...entry,
		homepage: "https://example.org/?token=private",
	};
	await command("save", 2, JSON.stringify({ ...index, plugins: [sensitive] }));
	assert.equal((await command("withdraw", 2)).status, 409);
	assert.equal((await command("publish", 3)).status, 422);
	await command("save", 3, "{");
	assert.equal((await command("publish", 4)).status, 422);
	const short = JSON.stringify({ format: 1, title: "A", plugins: [] });
	const full = short.replace("A", "x".repeat(256 * 1024 - short.length + 1));
	assert.equal((await command("save", 4, full)).status, 200);
	assert.equal((await command("publish", 5)).status, 413);
	assert.equal(await (await fetch(url)).text(), live);
});

test("a one-time restore preserves the last public bytes separately from a newer, incomplete draft", async (t) => {
	const source = await serve(t);
	const publicEntry = { ...entry, icon: "https://example.org/review.png" };
	await source.command(
		"save",
		0,
		JSON.stringify({ ...index, plugins: [publicEntry] }),
	);
	await source.command("publish", 1);
	const snapshot = await (await fetch(source.url)).text();
	const draft = "{\n  unfinished\n";
	const { request, command, url, restart } = await serve(t);
	const backup = { revision: 3, draft, published: 2, snapshot };
	const restore = { action: "restore", revision: 0, backup };
	assert.equal((await request(restore, "user")).status, 403);
	for (const invalid of [
		{ published: 4 },
		{ published: null },
		{ snapshot: null },
		{ snapshot: JSON.stringify(index) },
		{ snapshot: snapshot.replace("review.png", "review.png?secret=1") },
	]) {
		assert.equal(
			(await request({ ...restore, backup: { ...backup, ...invalid } })).status,
			422,
		);
	}
	assert.equal((await fetch(url)).status, 404);
	assert.equal((await request(restore)).status, 200);
	await restart();
	assert.deepEqual(await (await request()).json(), {
		revision: 3,
		draft,
		published: 2,
		locked: true,
		url,
	});
	assert.equal(await (await fetch(url)).text(), snapshot);
	assert.equal((await request(restore)).status, 409);
	await command("unlock", 3);
	await command("withdraw", 4);
	assert.equal((await request(restore)).status, 409);
	assert.equal((await fetch(url)).status, 404);
});

test("offline curation pins public npm releases and emits either a complete draft or nothing", () => {
	const url = "https://source.example/path/index.json";
	const input = JSON.stringify({
		...index,
		plugins: [
			entry,
			{ ...entry, name: "skip", description: "x".repeat(300_000) },
		],
	});
	const run = (...pins) =>
		spawnSync(
			process.execPath,
			[
				join(import.meta.dirname, "../dist/cli.js"),
				url,
				"@tools/review@1.0.0",
				...pins,
			],
			{ input, encoding: "utf8" },
		);
	const result = run();
	assert.equal(result.status, 0, result.stderr);
	const draft = JSON.parse(result.stdout);
	assert.deepEqual(draft.title, { en: "Team plugins", zh: "团队插件" });
	assert.equal(draft.plugins.length, 1);
	assert.equal(
		draft.plugins[0].icon,
		"https://source.example/path/icons/review.png",
	);
	assert.equal(draft.plugins[0].metadata.sortKeys.users, 0);
	assert.deepEqual(
		draft.plugins[0].versions.map((v) => v.version),
		["1.0.0"],
	);
	assert.deepEqual(draft.metadata, {
		categories: { tools: { title: "Tools" } },
		labels: { code: { title: "Code" } },
		sortKeys: index.metadata.sortKeys,
	});
	for (const pin of [
		"@tools/review@2.0.0",
		"@tools/review@latest",
		"skip@1.0.0",
	]) {
		const failure = run(pin);
		assert.equal(failure.status, 1);
		assert.equal(failure.stdout, "");
	}
});
