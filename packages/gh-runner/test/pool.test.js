import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkRepository, createPool } from "../src/pool.ts";
import { defaults, validRepository } from "../src/types.ts";

const config = {
	...defaults,
	repository: "owner/repo",
	enabled: true,
	concurrency: 2,
	labels: "ci",
};
const secret = "FAKE_PRIVATE_JIT";
async function world(t) {
	const directory = await mkdtemp(join(tmpdir(), "mtmh-fake-runner-"));
	const calls = [];
	const containers = new Map();
	const registrations = new Map();
	const clients = [];
	const runnerStarts = [];
	const state = {
		unavailable: false,
		ambiguous: false,
		legacy: false,
		block: undefined,
		admin: true,
		arch: "linux/x86_64",
	};
	let serial = 0;
	const run = async (program, args, options) => {
		calls.push([program, ...args]);
		if (program === "gh") {
			assert.equal(args[args.indexOf("--hostname") + 1], "github.com");
			if (args[0] === "auth") return "";
			if (args.includes(".total_count")) return "2";
			if (args.includes("--paginate")) {
				if (state.unavailable) throw new Error(secret);
				return [...registrations.values()]
					.map(({ id, name, status, busy }) =>
						[id, name, status, busy].join("\t"),
					)
					.join("\n");
			}
			if (args.includes("POST")) {
				const name = args.find((a) => a.startsWith("name=")).slice(5);
				const id = ++serial;
				registrations.set(id, { name, id, status: "offline", busy: false });
				if (state.block) {
					state.block.started.resolve();
					await state.block.resume.promise;
				}
				return `${id}\t${secret}`;
			}
			if (args.includes("DELETE")) {
				if (state.deleteUnavailable) throw new Error(secret);
				registrations.delete(Number(args.at(-1).split("/").at(-1)));
				return "";
			}
			if (args.some((a) => a.includes("runs?"))) return "901";
			if (args.some((a) => a.includes("/jobs?"))) return "1\t456";
			return `owner/repo\t${state.admin}`;
		}
		if (args[0] === "info") return state.arch;
		if (args[0] === "ps") {
			if (state.legacy)
				return args.at(-1) === "{{.Names}}"
					? "mtm-gh-runner-0-dind"
					: "legacy\tmtm-gh-runner-0-dind\trunning\tUp";
			return [...containers.values()]
				.map((c) => [c.id, c.name, c.state, c.detail, ...c.labels].join("\t"))
				.join("\n");
		}
		if (args[0] === "run") {
			const name = args[args.indexOf("--name") + 1];
			const id = (++serial).toString(16).padStart(64, "0");
			const labels = args
				.filter((_, i) => args[i - 1] === "--label")
				.map((a) => a.split("=")[1]);
			containers.set(id, { name, id, state: "running", detail: "Up", labels });
			if (!args.includes("--privileged")) {
				runnerStarts.push({ args, env: options.env });
				registrations.get(Number(labels[5])).status = "online";
				if (state.ambiguous) throw new Error(secret);
			}
			return id;
		}
		if (args[0] === "exec") return "29";
		if (args[0] === "rm") {
			containers.delete(args.at(-1));
			return "";
		}
		throw new Error("Unexpected command");
	};
	function client(home = directory, lockPath = join(directory, "host.lock")) {
		let timer;
		let reply;
		let clock = 1000;
		const pool = createPool(home, (s) => reply.resolve(s), {
			run,
			lockPath,
			now: () => ++clock,
			schedule: (tick, ms) => {
				assert.equal(timer, undefined);
				timer = { tick, ms };
				return () => {
					timer = undefined;
				};
			},
		});
		clients.push(pool);
		return {
			pool,
			get delay() {
				return timer?.ms;
			},
			async step(next) {
				reply = Promise.withResolvers();
				if (next) pool.update(next);
				else {
					const tick = timer.tick;
					timer = undefined;
					tick();
				}
				const result = await reply.promise;
				await new Promise((resolve) => setImmediate(resolve));
				return result;
			},
		};
	}
	t.after(async () => {
		for (const pool of clients) await pool.close();
		await rm(directory, { recursive: true, force: true });
	});
	const runners = () =>
		[...containers.values()].filter((c) => c.labels[3] === "runner");
	function exit(c) {
		c.state = "exited";
		c.detail = "Exited (0)";
		const r = registrations.get(Number(c.labels[5]));
		if (r) {
			r.status = "offline";
			r.busy = false;
		}
	}
	return {
		client,
		run,
		state,
		containers,
		calls,
		registrations,
		runnerStarts,
		runners,
		exit,
		directory,
	};
}

test("unconfigured and never-started pools are inert and report a sync time", async (t) => {
	const w = await world(t);
	const c = w.client();
	assert.ok((await c.step(defaults)).lastSync);
	assert.ok((await c.step({ ...config, enabled: false })).lastSync);
	assert.deepEqual(w.calls, []);
	assert.equal(c.delay, undefined);
});

test("repository check requires matching name, admin, runner list and Linux x64 without writing", async (t) => {
	const w = await world(t);
	const signal = new AbortController().signal;
	for (const invalid of [
		"-user/repo",
		"user-/repo",
		"x/.",
		"x/..",
		"a/b?x",
		"a/b/c",
		"a/b\n",
	])
		assert.equal(validRepository(invalid), false);
	assert.equal(validRepository("o-ne/.github"), true);
	await assert.rejects(
		checkRepository("owner/other", signal, w.run),
		/administrator/,
	);
	w.state.admin = false;
	await assert.rejects(
		checkRepository(config.repository, signal, w.run),
		/administrator/,
	);
	w.state.admin = true;
	w.state.arch = "linux/arm64";
	await assert.rejects(
		checkRepository(config.repository, signal, w.run),
		/Linux x64/,
	);
	w.state.arch = "linux/amd64";
	assert.match(
		await checkRepository(config.repository, signal, w.run),
		/verified/,
	);
	assert.ok(
		w.calls.some((args) =>
			args.includes("repos/owner/repo/actions/runners?per_page=1"),
		),
	);
	assert.ok(!w.calls.some((args) => args.includes("--method")));
	await assert.rejects(
		checkRepository(config.repository, signal, async () => {
			throw new Error(secret);
		}),
		(e) => !e.message.includes(secret),
	);
});

test("each slot has dedicated DinD, environment-only JIT, durable identity and periodic recovery", async (t) => {
	const w = await world(t);
	const c = w.client();
	const first = await c.step(config);
	assert.equal(first.error, undefined);
	assert.equal(first.slots.length, 2);
	assert.equal(w.containers.size, 4);
	assert.ok(
		w.runnerStarts.every(
			(s) => s.env.ACTIONS_RUNNER_INPUT_JITCONFIG === secret,
		),
	);
	assert.ok(!JSON.stringify(w.calls).includes(secret));
	assert.notEqual(
		w.runnerStarts[0].args.find((s) => s.endsWith(":/opt/cache")),
		w.runnerStarts[1].args.find((s) => s.endsWith(":/opt/cache")),
	);
	assert.equal(w.calls.filter((a) => a.includes("--privileged")).length, 2);
	assert.ok(
		w.calls.some(
			(a) =>
				a.includes("labels[]=self-hosted") &&
				a.includes("labels[]=repo") &&
				a.includes("labels[]=ci"),
		),
	);
	const second = await c.step();
	assert.ok(second.slots.every((s) => s.status === "idle"));
	w.registrations.get(1).busy = true;
	const third = await c.step();
	assert.equal(third.slots[0].status, "busy");
	assert.equal(
		third.slots[0].jobUrl,
		"https://github.com/owner/repo/actions/runs/901/job/456",
	);
	w.state.unavailable = true;
	const stale = await c.step();
	assert.ok(stale.error && !stale.error.includes(secret));
	assert.equal(stale.lastSync, third.lastSync);
	assert.ok(stale.slots.every((s) => s.status === "unknown" && !s.jobUrl));
	const delay = c.delay;
	await c.step();
	assert.ok(c.delay > delay);
	w.state.unavailable = false;
	assert.equal((await c.step()).slots[0].status, "busy");
	assert.equal(c.delay, 5000);
	await c.pool.close();
	const recovered = w.client();
	const snapshot = await recovered.step({ ...config, enabled: false });
	assert.deepEqual(
		snapshot.slots.map((s) => s.runnerId),
		first.slots.map((s) => s.runnerId),
	);
	assert.ok(snapshot.slots.every((s) => s.draining));
	assert.equal(w.runnerStarts.length, 2);
	assert.ok(!w.calls.some((a) => a.includes("DELETE") || a[1] === "rm"));
});

test("shrink and pause never unregister listeners or overfill when low indices exit first", async (t) => {
	const w = await world(t);
	const c = w.client();
	await c.step(config);
	const low = w.runners()[0];
	const high = w.runners()[1];
	const reduced = await c.step({ ...config, concurrency: 1 });
	assert.equal(reduced.slots.filter((s) => s.draining).length, 1);
	assert.equal(w.containers.size, 4);
	assert.equal(w.registrations.size, 2);
	w.exit(low);
	const kept = await c.step();
	assert.equal(kept.slots.length, 1);
	assert.equal(kept.slots[0].name, high.name);
	assert.equal(w.runnerStarts.length, 2);
	assert.equal(w.registrations.size, 1);
	assert.ok(!w.calls.find((a) => a.at(-1) === low.id && a.includes("--force")));
	await c.step({ ...config, enabled: false });
	assert.equal(w.registrations.size, 1);
	w.exit(high);
	const empty = await c.step();
	assert.deepEqual(empty.slots, []);
	assert.equal(w.containers.size, 0);
	assert.equal(c.delay, undefined);
	assert.equal((await w.client().step(config)).slots.length, 2);
});

test("ambiguous launch failure is reported, not deleted; the next scan adopts the live job", async (t) => {
	const w = await world(t);
	w.state.ambiguous = true;
	const c = w.client();
	const result = await c.step(config);
	assert.ok(result.error && !result.error.includes(secret));
	assert.equal(w.runnerStarts.length, 1);
	assert.equal(w.containers.size, 2);
	assert.equal(w.registrations.size, 1);
	w.state.ambiguous = false;
	const next = await c.step();
	assert.equal(next.slots[0].status, "idle");
	assert.equal(w.runnerStarts.length, 2);
	w.registrations.get(1).name = "other";
	w.exit(w.runners()[0]);
	assert.equal((await c.step()).slots[0].status, "unknown");
	assert.equal(w.containers.size, 4);
	assert.ok(!w.calls.some((a) => a.includes("DELETE")));
});

test("locked host, foreign resources and legacy containers block new launches", async (t) => {
	const w = await world(t);
	const c = w.client();
	w.state.legacy = true;
	assert.match((await c.step(config)).error, /Legacy/);
	assert.equal(w.runnerStarts.length, 0);
	w.state.legacy = false;
	await c.step();
	const other = w.client(join(w.directory, "elsewhere"));
	assert.match((await other.step(config)).error, /lock/);
	await c.pool.close();
	assert.match((await other.step()).error, /profile/);
	assert.equal(w.runnerStarts.length, 2);
	assert.ok(!w.calls.some((a) => a.includes("DELETE") || a[1] === "rm"));
});

test("a superseded JIT response cannot launch after a pause", async (t) => {
	const w = await world(t);
	const c = w.client();
	const block = {
		started: Promise.withResolvers(),
		resume: Promise.withResolvers(),
	};
	w.state.block = block;
	const waiting = c.step(config);
	await block.started.promise;
	c.pool.update({ ...config, concurrency: 3 });
	c.pool.update({ ...config, enabled: false });
	block.resume.resolve();
	const stopped = await waiting;
	assert.deepEqual(stopped.slots, []);
	assert.equal(w.containers.size, 0);
	assert.equal(w.calls.filter((a) => a.includes("POST")).length, 1);
	assert.ok(!w.calls.some((a) => a.includes("DELETE")));
});

test("only orphaned DinD is removed; an unverified active registration keeps its sidecar", async (t) => {
	const w = await world(t);
	const c = w.client();
	await c.step(config);
	const runner = w.runners()[0];
	w.containers.delete(runner.id);
	await c.step({ ...config, enabled: false });
	assert.equal(w.containers.size, 3);
	w.registrations.delete(1);
	await c.step();
	assert.equal(w.containers.size, 2);
	assert.ok(!w.calls.some((a) => a.includes("DELETE")));
});

test("only confirmed terminal runners are retired; failed exits back off and reuse the matching slot cache", async (t) => {
	const w = await world(t);
	const c = w.client();
	const single = { ...config, concurrency: 1 };
	await c.step(single);
	const first = w.runners()[0];
	const registration = w.registrations.get(1);
	registration.status = "offline";
	for (const state of ["paused", "restarting", "created", "removing"]) {
		first.state = state;
		const snapshot = await c.step();
		assert.equal(snapshot.slots[0].status, "unknown");
		assert.equal(w.runnerStarts.length, 1);
		assert.equal(w.containers.size, 2);
		assert.equal(w.registrations.size, 1);
	}
	w.exit(first);
	first.detail = "Exited (1) 2 seconds ago";
	registration.busy = true;
	await c.step();
	assert.equal(w.containers.size, 2);
	registration.busy = false;
	assert.match((await c.step()).error, /unsuccessfully/);
	assert.ok(c.delay > 5000);
	assert.equal(w.containers.size, 0);
	assert.equal(w.registrations.size, 0);
	const replacement = await c.step();
	assert.equal(replacement.slots.length, 1);
	assert.notEqual(replacement.slots[0].runnerId, 1);
	const volumes = w.runnerStarts.map((s) =>
		s.args.find((arg) => arg.endsWith(":/opt/cache")),
	);
	assert.ok(volumes[0]);
	assert.equal(volumes[0], volumes[1]);
	assert.equal(w.calls.filter((a) => a.includes("DELETE")).length, 1);
});

test("a failed deregistration keeps the terminal runner as evidence for a retry", async (t) => {
	const w = await world(t);
	const c = w.client();
	await c.step({ ...config, concurrency: 1 });
	w.exit(w.runners()[0]);
	w.state.deleteUnavailable = true;
	const snapshot = await c.step({ ...config, enabled: false });
	assert.match(snapshot.error, /GitHub/);
	assert.equal(w.containers.size, 2);
	w.state.deleteUnavailable = false;
	await c.step();
	assert.equal(w.registrations.size, 0);
	assert.equal(w.containers.size, 0);
});

test("closing during JIT delivery prevents a stale launch and releases the kernel lock", async (t) => {
	const w = await world(t);
	const c = w.client();
	const block = {
		started: Promise.withResolvers(),
		resume: Promise.withResolvers(),
	};
	w.state.block = block;
	c.pool.update(config);
	await block.started.promise;
	const closing = c.pool.close();
	block.resume.resolve();
	await closing;
	assert.equal(c.delay, undefined);
	assert.equal(w.containers.size, 0);
	assert.ok(!w.calls.some((args) => args.includes("DELETE")));
	w.state.block = undefined;
	assert.equal((await w.client().step(config)).slots.length, 2);
});
