import assert from "node:assert/strict";
import test from "node:test";
import { Context } from "@deepseek-ai/cordis";
import { Peer } from "@deepseek-ai/dsh-client-connection";
import { session } from "../src/session.ts";
import { viewer } from "../src/viewer.ts";

test("concurrent starts share a display and stale panels cannot stop its replacement", async () => {
	let starts = 0;
	const desktop = session(undefined, async (signal) => {
		starts++;
		await new Promise((resolve) => signal.addEventListener("abort", resolve));
	});
	const first = desktop.start("1440x900");
	assert.equal(desktop.start("1280x800").generation, first.generation);
	assert.equal(starts, 1);
	const stop = desktop.stop(first.generation);
	assert.throws(() => desktop.start("1440x900"));
	assert.equal((await stop).state, "stopped");
	const next = desktop.start("1280x800");
	assert.notEqual(next.generation, first.generation);
	await assert.rejects(desktop.stop(first.generation));
	assert.equal(desktop.read().generation, next.generation);
	await desktop.close();
	assert.throws(() => desktop.start("1440x900"));
});

test("only one viewer owns input; releasing a viewer does not end its desktop", async () => {
	const desktop = session(undefined, async (signal, _size, ready) => {
		ready({ port: 8444, authorization: "private" });
		await new Promise((resolve) => signal.addEventListener("abort", resolve));
	});
	const { generation } = desktop.start("1440x900");
	assert.equal(
		desktop.acquire("previous", () => {}),
		undefined,
	);
	const first = desktop.acquire(generation, () => {});
	assert.ok(first);
	assert.equal(
		desktop.acquire(generation, () => {}),
		undefined,
	);
	first.release();
	let disconnected = false;
	assert.ok(
		desktop.acquire(generation, () => {
			disconnected = true;
		}),
	);
	first.release();
	assert.equal(desktop.read().connected, true);
	await desktop.close();
	assert.equal(disconnected, true);
	assert.equal(
		desktop.acquire(generation, () => {}),
		undefined,
	);
});

test("a paused subscriber sees the latest state and a crash disconnects the viewer", async () => {
	const exit = Promise.withResolvers<void>();
	const desktop = session(undefined, (_signal, _size, ready) => {
		ready({ port: 8444, authorization: "private" });
		return exit.promise;
	});
	const updates = desktop.watch(new AbortController().signal);
	assert.equal((await updates.next()).value?.state, "stopped");
	const { generation } = desktop.start("1280x800");
	let disconnected = false;
	desktop.acquire(generation, () => {
		disconnected = true;
	});
	assert.deepEqual((await updates.next()).value, {
		state: "ready",
		generation,
		size: "1280x800",
		connected: true,
	});
	exit.resolve();
	const failure = (await updates.next()).value;
	assert.equal(failure?.state, "failed");
	assert.equal(failure?.connected, false);
	assert.equal(disconnected, true);
	const pending = updates.next();
	await desktop.close();
	assert.equal((await pending).done, true);
});

test("viewer requests require a live owner and the current display", async () => {
	const owner = new Peer(new Context(), { principal: { kind: "owner" } });
	const desktop = session(undefined, async (signal, _size, ready) => {
		ready({ port: 8444, authorization: "private" });
		await new Promise((resolve) => signal.addEventListener("abort", resolve));
	});
	const { page } = viewer(desktop);
	const { generation } = desktop.start("1280x800");
	const request = new Request(
		`https://host${page.path}/${generation}/index.html`,
	);
	assert.equal((await page.resource(request)).status, 403);
	await desktop.stop(generation);
	desktop.start("1280x800");
	assert.equal((await page.resource(request, owner)).status, 410);
	await owner.dispose();
	assert.equal((await page.resource(request, owner)).status, 403);
	await desktop.close();
});
