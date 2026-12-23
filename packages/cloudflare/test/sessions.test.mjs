import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import { buildSessionHeader } from "@deepseek-ai/dsh-session";
import {
	SessionAlreadyOwnedError,
	SessionHandleClosedError,
} from "@deepseek-ai/dsh-session-persistence";
import Sessions from "../dist/sessions.js";

async function mount(t, ...barriers) {
	const db = new DatabaseSync(":memory:");
	const ctx = new Context();
	t.after(async () => {
		await ctx.fiber.dispose();
		db.close();
	});
	ctx.provide("durableObject", {
		storage: {
			sql: {
				exec(query, ...params) {
					if (query.startsWith("CREATE")) return db.exec(query);
					const rows = db.prepare(query).all(...params);
					return Object.assign(rows, { toArray: () => rows });
				},
			},
			transactionSync(run) {
				db.exec("BEGIN");
				try {
					const value = run();
					db.exec("COMMIT");
					return value;
				} catch (error) {
					db.exec("ROLLBACK");
					throw error;
				}
			},
			sync: () => barriers.shift()?.() ?? Promise.resolve(),
		},
	});
	await ctx.plugin(Sessions);
	return ctx.sessionPersistence;
}

const start = { type: "turn/start", seq: 0, time: 1, data: { turn: 1 } };
const child = buildSessionHeader("child", { isSeeded: true, createdAt: 1 });
const fork = {
	inheritedEventCount: 1,
	parentSource: {
		sessionId: "parent",
		endSeq: 1,
		events: [
			start,
			{ type: "session/end-seed", seq: 1, time: 2, data: { inherited: true } },
		],
	},
};

test("a fork reserves its writer but does not return it until sync completes", async (t) => {
	const sync = Promise.withResolvers();
	const store = await mount(t, () => sync.promise);
	const creating = store.create(child, fork);
	try {
		await assert.rejects(
			store.open(child.id, "write"),
			SessionAlreadyOwnedError,
		);
		assert.equal(await Promise.race([creating, null]), null);
	} finally {
		sync.resolve();
	}
	const writer = await creating;
	assert.deepEqual((await writer.read()).events, fork.parentSource.events);
});

test("a failed fork sync releases ownership and leaves committed history readable", async (t) => {
	const failure = new Error("fork sync failed");
	const store = await mount(t, () => Promise.reject(failure));
	await assert.rejects(store.create(child, fork), (error) => error === failure);
	const writer = await store.open(child.id, "write");
	assert.deepEqual((await writer.read()).events, fork.parentSource.events);
});

test("close refuses operations immediately but holds ownership until sync completes", async (t) => {
	const sync = Promise.withResolvers();
	const store = await mount(t, () => sync.promise);
	const writer = await store.create(buildSessionHeader("closing"));
	await writer.append([start]);
	const closing = writer.close();
	try {
		assert.equal(writer[Symbol.asyncDispose](), closing);
		await assert.rejects(writer.read(), SessionHandleClosedError);
		await assert.rejects(writer.append([]), SessionHandleClosedError);
		await assert.rejects(writer.flush(), SessionHandleClosedError);
		await assert.rejects(
			store.open(writer.id, "write"),
			SessionAlreadyOwnedError,
		);
	} finally {
		sync.resolve();
	}
	await closing;
	const next = await store.open(writer.id, "write");
	assert.deepEqual((await next.read()).events, [start]);
});

test("service flush observes failed closes alongside active writers", async (t) => {
	const sync = Promise.withResolvers();
	const active = Promise.withResolvers();
	const store = await mount(
		t,
		() => sync.promise,
		() => active.promise,
	);
	const writer = await store.create(buildSessionHeader("failing"));
	await writer.append([start]);
	const other = await store.create(buildSessionHeader("active"));
	await other.append([start]);
	const closing = writer.close();
	const flushing = store.flush();
	const failure = new Error("close sync failed");
	sync.reject(failure);
	await assert.rejects(closing, (error) => error === failure);
	active.resolve();
	await assert.rejects(flushing, { name: "AggregateError", errors: [failure] });
	await assert.rejects(writer.close(), (error) => error === failure);
	await store.open(writer.id, "write");
});
