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
		ready({
			home: "/private",
			env: {
				DISPLAY: ":42",
				XAUTHORITY: "/private/auth",
				DBUS_SESSION_BUS_ADDRESS: "unix:path=/private/bus",
			},
		});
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
		ready({
			home: "/private",
			env: {
				DISPLAY: ":42",
				XAUTHORITY: "/private/auth",
				DBUS_SESSION_BUS_ADDRESS: "unix:path=/private/bus",
			},
		});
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
		control: "user",
		assigned: false,
		switching: false,
		revision: desktop.read().revision,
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
		ready({
			home: "/private",
			env: {
				DISPLAY: ":42",
				XAUTHORITY: "/private/auth",
				DBUS_SESSION_BUS_ADDRESS: "unix:path=/private/bus",
			},
		});
		await new Promise((resolve) => signal.addEventListener("abort", resolve));
	});
	const { page } = viewer(desktop);
	const { generation } = desktop.start("1280x800");
	const request = new Request(
		`https://host${page.path}?generation=${generation}&revision=${desktop.read().revision}`,
	);
	assert.equal((await page.resource(request)).status, 403);
	await desktop.stop(generation);
	desktop.start("1280x800");
	assert.equal((await page.resource(request, owner)).status, 410);
	await owner.dispose();
	assert.equal((await page.resource(request, owner)).status, 403);
	await desktop.close();
});

function fixture() {
	const desktop = session(undefined, async (signal, _size, ready) => {
		ready({
			home: "/private",
			env: {
				DISPLAY: ":42",
				XAUTHORITY: "/private/auth",
				DBUS_SESSION_BUS_ADDRESS: "unix:path=/private/bus",
			},
		});
		await new Promise((resolve) => signal.addEventListener("abort", resolve));
	});
	const agent = { id: "session", ctx: new Context() };
	const signal = new AbortController().signal;
	return { agent, desktop, signal };
}

test("only the live owner may operate a lazy desktop, and disposal releases it", async () => {
	const { desktop, agent, signal } = fixture();
	await desktop.execute(agent, signal, undefined, async () => true);
	const { revision } = desktop.read();
	assert.equal(desktop.read().connected, false);
	await assert.rejects(
		desktop.execute({ ...agent }, signal, revision, async () => true),
		/busy/,
	);
	await agent.ctx.fiber.dispose();
	assert.equal(desktop.read().state, "stopped");
	await desktop.close();
});

test("takeover drains active input, drops queued work and invalidates previous observations", async () => {
	const { desktop, agent, signal } = fixture();
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const task = desktop.execute(agent, signal, undefined, async () => {
		started.resolve();
		await finish.promise;
	});
	await started.promise;
	const { generation, revision } = desktop.read();
	let writes = 0;
	const queued = desktop.execute(agent, signal, revision, async () => ++writes);
	const handing = desktop.control(generation, revision, "user");
	assert.equal(
		desktop.acquire(generation, () => {}),
		undefined,
	);
	finish.resolve();
	await Promise.allSettled([task]);
	await assert.rejects(queued);
	await handing;
	await assert.rejects(
		desktop.execute(agent, signal, undefined, async () => ++writes),
	);
	const lease = desktop.acquire(generation, () => {});
	assert.equal(lease?.writable, true);
	lease?.release();
	assert.equal(desktop.read().control, "user");
	await assert.rejects(desktop.control(generation, revision, "agent"));
	await desktop.control(generation, desktop.read().revision, "agent");
	await assert.rejects(
		desktop.execute(agent, signal, revision, async () => ++writes),
	);
	assert.equal(writes, 0);
	assert.equal(desktop.acquire(generation, () => {})?.writable, false);
	await desktop.close();
	await agent.ctx.fiber.dispose();
});

test("a failed opening observation releases the desktop for another session", async () => {
	const { desktop, agent, signal } = fixture();
	await assert.rejects(
		desktop.execute(agent, signal, undefined, async () => {
			throw new Error("Driver unavailable");
		}),
		/Driver unavailable/,
	);
	assert.equal(desktop.read().state, "stopped");
	await desktop.close();
	await agent.ctx.fiber.dispose();
});
