import assert from "node:assert/strict";
import test from "node:test";
import { Control } from "../src/control.ts";

test("takeover drains the current operation and invalidates queued agent work even after release", async () => {
	const control = new Control(() => {});
	const queued = control.admit();
	const wait = Promise.withResolvers<void>();
	const current = control.run(queued, () => wait.promise);
	const window = Symbol();
	const handoff = control.take(window);
	assert.equal(control.mode, "pending");
	assert.throws(() => control.admit());
	await assert.rejects(control.take(Symbol()));
	wait.resolve();
	await Promise.all([current, handoff]);
	assert.equal(control.mode, "human");
	await control.release(window);
	assert.equal(control.mode, "agent");
	await assert.rejects(control.run(queued, async () => true));
	assert.equal(await control.run(control.admit(), async () => 42), 42);
});

test("losing the viewer pauses automation and fences stale input during reconnection", async () => {
	const control = new Control(() => {});
	const first = Symbol(),
		second = Symbol();
	await control.take(first);
	const epoch = control.epoch;
	const wait = Promise.withResolvers<void>();
	const input = control.input(first, epoch, () => wait.promise);
	await Promise.resolve();
	control.drop(first);
	assert.equal(control.mode, "paused");
	assert.throws(() => control.admit());
	const next = control.take(second);
	assert.equal(control.mode, "pending");
	wait.resolve();
	await Promise.all([input, next]);
	control.drop(first);
	await assert.rejects(control.release(first));
	await assert.rejects(control.input(first, epoch, async () => {}));
	await assert.rejects(control.input(second, epoch, async () => {}));
	assert.equal(control.owner, second);
	await control.release(second);
	assert.equal(control.mode, "agent");
});

test("explicit handback drains accepted keystrokes before admitting the agent", async () => {
	const control = new Control(() => {});
	const owner = Symbol();
	await control.take(owner);
	const epoch = control.epoch;
	const typed: string[] = [];
	const input = control.input(owner, epoch, async () => {
		typed.push("last");
	});
	const release = control.release(owner);
	assert.throws(() => control.admit());
	await Promise.all([input, release]);
	assert.deepEqual(typed, ["last"]);
	assert.equal(control.mode, "agent");
});
