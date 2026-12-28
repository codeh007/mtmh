import assert from "node:assert/strict";
import test from "node:test";
import { control } from "../src/control.ts";
import { defaults, runnerLabels } from "../src/types.ts";

function fixture(config = {}, check = async () => {}) {
	const updates = [];
	const service = control({
		check,
		async persist(patch, expected) {
			assert.equal(expected, service.read().revision);
			service.configure({ ...service.read().config, ...patch }, expected + 1);
		},
		update: (value) => updates.push(value),
	});
	service.configure({ ...defaults, ...config }, 0);
	return { ...service, updates };
}

test("an unconfigured pool is inert; invalid edits never reach the profile", async () => {
	const service = fixture();
	for (const patch of [
		{ enabled: true },
		{ repository: "https://github.com/team/repo" },
		{ repository: "team/.." },
		{ repository: "team/repo\n" },
		{ concurrency: 0 },
		{ concurrency: 33 },
		{ groupId: 0.5 },
		{ labels: "ci,,unix" },
		{ agentLimit: 99 },
	])
		await assert.rejects(service.save(patch, 0));
	assert.equal(service.read().revision, 0);
	assert.equal(
		service.updates.some((value) => value.enabled),
		false,
	);
	const { config } = await service.save(
		{ repository: "org/Repo", labels: "CI, linux,ci" },
		0,
	);
	assert.deepEqual(runnerLabels(config), [
		"self-hosted",
		"linux",
		"x64",
		"Repo",
		"CI",
	]);
});

test("the repository stays pinned until reconciliation has confirmed a full drain", async () => {
	const service = fixture({ repository: "org/one", enabled: true });
	const change = { repository: "org/two" };
	await assert.rejects(service.save({ ...change, enabled: false }, 0));
	await service.save({ enabled: false }, 0);
	await assert.rejects(service.save(change, 1));
	service.publish({
		slots: [{ index: 0, status: "idle", name: "old", draining: true }],
		lastSync: 1,
	});
	await assert.rejects(service.save(change, 1));
	service.publish({ slots: [], lastSync: 2, error: "Docker unavailable" });
	await assert.rejects(service.save(change, 1));
	service.publish({ slots: [], lastSync: 3 });
	assert.equal((await service.save(change, 1)).config.repository, "org/two");
	assert.equal(service.read().lastSync, null);
});

test("an external edit cannot silently transfer a running pool or its permissions", async () => {
	const service = fixture({
		repository: "org/old",
		enabled: true,
		agentAccess: "manage",
	});
	const slot = { index: 0, name: "one", status: "busy", draining: false };
	service.publish({ slots: [slot], lastSync: 1 });
	service.configure({ ...service.read().config, repository: "org/new" }, 1);
	assert.equal(service.updates.at(-1).repository, "org/old");
	assert.equal(service.updates.at(-1).enabled, false);
	assert.equal(service.read().config.agentAccess, "off");
	assert.equal(service.read().slots[0].draining, true);
	service.publish({ slots: [], lastSync: 2 });
	assert.match(service.read().error, /repository/);
	await assert.rejects(service.save({ enabled: true }, 1));
	await service.save({ repository: "org/old" }, 1);
	assert.equal(service.read().error, undefined);
});

test("an immediate stop cannot reuse the pre-start sync as proof of drain", async () => {
	const service = fixture({ repository: "org/old" });
	service.publish({ slots: [], lastSync: 1 });
	await service.save({ enabled: true }, 0);
	await service.save({ enabled: false }, 1);
	await assert.rejects(service.save({ repository: "org/new" }, 2));
	service.publish({ slots: [], lastSync: 2 });
	await service.save({ repository: "org/new" }, 2);
});

test("revocation during preflight invalidates the start without resetting the pool", async () => {
	const pending = Promise.withResolvers();
	const service = fixture(
		{ repository: "org/project", agentAccess: "manage" },
		() => pending.promise,
	);
	const start = service.save({ enabled: true }, 0);
	await service.save({ agentAccess: "off" }, 0);
	pending.resolve();
	await assert.rejects(start, /changed/);
	assert.equal(service.updates.length, 1);
	assert.equal(service.read().config.enabled, false);
	await assert.rejects(service.save({ concurrency: 3 }, 0), /changed/);
});

test("cancelling an approved turn during preflight prevents a late start", async () => {
	const pending = Promise.withResolvers();
	const service = fixture({ repository: "org/project" }, () => pending.promise);
	const turn = new AbortController();
	const start = service.save({ enabled: true }, 0, turn.signal);
	turn.abort();
	pending.resolve();
	await assert.rejects(start, { name: "AbortError" });
	assert.equal(service.read().config.enabled, false);
	assert.equal(service.read().revision, 0);
});

test("subscriptions start with current truth, coalesce and close on abort or unload", async () => {
	const service = fixture();
	const client = new AbortController();
	const one = service.watch(client.signal);
	const two = service.watch(new AbortController().signal);
	assert.deepEqual((await one.next()).value.config, defaults);
	await two.next();
	service.publish({ lastSync: 1, slots: [] });
	service.publish({ lastSync: 2, slots: [] });
	assert.equal((await one.next()).value.lastSync, 2);
	assert.equal((await two.next()).value.lastSync, 2);
	const waiting = one.next();
	client.abort();
	assert.equal((await waiting).done, true);
	const closing = two.next();
	service.close();
	assert.equal((await closing).done, true);
	await assert.rejects(service.save({ agentAccess: "read" }, 0));
});
