import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempDisposableSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import * as Connection from "@deepseek-ai/dsh-client-connection";
import * as plugin from "../src/host.ts";
import { createTunnel } from "../src/tunnel.ts";

const id = "a".repeat(32);
const code = `${id}.${"b".repeat(64)}`;
const token = "c".repeat(64);
const url = `https://r-${id}.yuepa8.com/`;
const trustedHosts = [new URL(url).host];
const local = "127.0.0.1:3080";
function request(body, host = local) {
	return new Request("http://dsh.internal/api/mtmh/tunnel", {
		method: body ? "POST" : "GET",
		headers: {
			host,
			origin: `http://${host}`,
			"content-type": "application/json",
		},
		body: JSON.stringify(body),
	});
}
function mount(t, startup = {}, dir) {
	const sockets = [];
	if (!dir) {
		const profile = mkdtempDisposableSync(join(tmpdir(), "mtmh-test-"));
		dir = profile.path;
		t.after(() => profile.remove());
	}
	const tunnel = createTunnel(
		dir,
		`http://${local}`,
		startup,
		(endpoint, options) => {
			assert.equal(endpoint, `wss://yuepa8.com/__mtm/tunnel/connect/${id}`);
			assert.deepEqual(options.headers, { Authorization: `Bearer ${token}` });
			const socket = Object.assign(new EventEmitter(), {
				terminate() {
					this.emit("close", 1006);
				},
			});
			sockets.push(socket);
			return socket;
		},
	);
	t.after(tunnel.dispose);
	async function call(body, host) {
		const res = await tunnel.fetch(request(body, host));
		const text = await res.text();
		assert(!text.includes(code) && !text.includes(token));
		return { status: res.status, ...(text ? JSON.parse(text) : {}) };
	}
	return { sockets, call, dir, dispose: tunnel.dispose };
}
const pair = { action: "pair", code, confirm: true };
const enable = { action: "enable", confirm: true };
function platform(t, data = { id, token, url }) {
	return t.mock.method(globalThis, "fetch", async (endpoint, init) => {
		assert.equal(endpoint, "https://yuepa8.com/__mtm/tunnel/claim");
		assert.equal(init.method, "POST");
		assert.equal(init.redirect, "error");
		assert.deepEqual(JSON.parse(init.body), { code });
		return Response.json(data);
	});
}
test("native connection restricts management to owners and removes the route on disposal", async (t) => {
	using profile = mkdtempDisposableSync(join(tmpdir(), "mtmh-test-"));
	const ctx = new Context();
	t.after(() => ctx.fiber.dispose());
	await ctx.use(Connection);
	ctx.provide("profileContext", { dir: profile.path });
	ctx.provide("webStartup", { trustedHosts: [] });
	ctx.provide("webServer", {
		getOrigin: () => `http://${local}`,
		register: () => () => {},
	});
	const loaded = ctx.use(plugin);
	await loaded;
	const handler = ctx.connection.createSharedFetchHandler("/api");
	const get = (peer) => handler.fetch(request(), peer);
	assert.equal((await get({ principal: { kind: "guest" } })).status, 403);
	assert.equal((await get(ctx.connection.browserPeer)).status, 200);
	await loaded.dispose();
	assert.equal((await get(ctx.connection.browserPeer)).status, 404);
});
test("only a confirmed local request may spend a code and inconsistent claims are not saved", async (t) => {
	const fetch = platform(t, { id, token, url: "https://example.com/" });
	const { call } = mount(t);
	assert.equal((await call(pair, trustedHosts[0])).status, 403);
	assert.equal((await call({ ...pair, confirm: false })).status, 400);
	assert.equal((await call({ ...pair, code: "malformed" })).status, 400);
	assert.equal(fetch.mock.callCount(), 0);
	assert.equal((await call(pair)).status, 502);
	assert.equal(fetch.mock.callCount(), 1);
	assert.equal((await call()).state, "unpaired");
});
test("owner pairs offline, restarts with both flags, explicitly enables, restores and unpairs", async (t) => {
	platform(t);
	const { call, sockets, dir, dispose } = mount(t);
	assert.equal((await call(pair)).url, url);
	assert.equal((await call(enable)).status, 409);
	assert.equal(sockets.length, 0);
	assert.equal(
		statSync(join(dir, "mtmh-tunnel", "device.json")).mode & 0o777,
		0o600,
	);
	dispose();
	const flags = { publicUrl: url, trustedHosts };
	const ready = mount(t, flags, dir);
	assert.equal(ready.sockets.length, 0);
	assert.equal((await ready.call({ ...enable, confirm: false })).status, 400);
	assert.equal((await ready.call(enable)).state, "connecting");
	assert.equal(ready.sockets.length, 1);
	ready.dispose();
	const restored = mount(t, flags, dir);
	assert.equal(restored.sockets.length, 1);
	assert.equal((await restored.call({ action: "disable" })).state, "disabled");
	assert.equal(
		(await restored.call({ action: "unpair", confirm: true })).state,
		"unpaired",
	);
	assert.equal((await mount(t, flags, dir).call()).state, "unpaired");
});
test("temporary loss reconnects with backoff, revocation and conflict stop even after restart", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	platform(t);
	for (const [code, state] of [
		[4001, "revoked"],
		[4002, "conflict"],
	]) {
		const flags = { publicUrl: url, trustedHosts };
		const { sockets, call, dir } = mount(t, flags);
		await call(pair);
		await call(enable);
		sockets[0].emit("close", 1006);
		assert.equal(sockets.length, 1);
		t.mock.timers.tick(2000);
		assert.equal(sockets.length, 2);
		sockets[1].emit("close", code);
		assert.equal((await call()).state, state);
		t.mock.timers.tick(100000);
		assert.equal(sockets.length, 2);
		assert.equal(mount(t, flags, dir).sockets.length, 0);
	}
});
