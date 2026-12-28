import assert from "node:assert/strict";
import { test } from "node:test";
import { installTools } from "../src/agent.ts";
import { defaults } from "../src/types.ts";

const owner = { kind: "user", rpcId: "request-1" };
const status = "gh_runner_status";
const manage = "gh_runner_manage";
const resize = { action: "set_concurrency", concurrency: 4 };
function harness(config = {}, request) {
	const session = { id: "session", header: {} };
	const main = {
		id: session.id,
		session,
		status: "running",
		inbox: { nextTurn: [] },
	};
	const agents = [main];
	const state = {
		config: {
			...defaults,
			repository: "acme/project",
			agentAccess: "manage",
			agentLimit: 4,
			...config,
		},
		revision: 3,
		lastSync: 123,
		slots: [
			{
				status: "idle",
				draining: false,
				jobUrl: "https://github.com/acme/project/actions/runs/8?secret=token",
			},
			{
				status: "busy",
				draining: true,
				jobUrl: "https://github.com/acme/project/actions/runs/9",
			},
		],
		error: "secret",
	};
	let registry;
	const events = {};
	const dispose = [];
	const ctx = {
		agents: {
			list: () => agents,
			get: (id) => agents.find((agent) => agent.id === id),
			currentInitiator: () => main,
		},
		tools: {
			include: (tools) => {
				registry = tools;
			},
		},
		get: (key) => (key === "approval" && request ? { request } : undefined),
		on: (event, fn) => {
			events[event] = fn;
		},
		effect: (fn) => dispose.push(fn()),
	};
	const writes = [];
	const refresh = installTools(
		ctx,
		() => state,
		async (patch, revision) => {
			writes.push({ patch, revision });
			Object.assign(state.config, patch);
			state.revision++;
			return state;
		},
	);
	function turn(source, agent = main) {
		agent.inbox = { nextTurn: [{ source }] };
		events["session/event"](agent.session, { type: "turn/start" });
		events["session/event"](agent.session, {
			type: "user/message",
			data: { source },
		});
	}
	turn(owner);
	const exec = {
		agent: main,
		signal: new AbortController().signal,
		callId: "call",
	};
	return {
		main,
		agents,
		ctx,
		exec,
		events,
		turn,
		refresh,
		state,
		writes,
		registry,
		close: () => {
			for (const fn of dispose) fn();
		},
		call: (args = resize) => registry.get(manage, main).execute(args, exec),
	};
}

test("only a live owner turn gets per-agent access; revocation invalidates even a captured tool", async () => {
	const h = harness({ agentAccess: "off", repository: "Acme/Project" });
	const names = (agent) => h.registry.getAll(agent).map((t) => t.name);
	assert.deepEqual(names(h.main), []);
	h.state.config.agentAccess = "read";
	h.refresh();
	assert.deepEqual(names(h.main), [status]);
	const query = h.registry.get(status, h.main);
	const view = await query.execute({}, h.exec);
	assert.equal(view.online, 2);
	assert.equal(view.busy, 1);
	assert.equal(view.draining, 1);
	assert.deepEqual(view.jobs, [
		"https://github.com/acme/project/actions/runs/9",
	]);
	assert.doesNotMatch(JSON.stringify(view), /secret/);
	h.state.config.agentAccess = "manage";
	h.refresh();
	assert.deepEqual(names(h.main), [status, manage]);
	const child = {
		id: "child",
		session: { id: "child", header: { origin: "subagent" } },
	};
	h.agents.push(child);
	h.events["agent/created"]({ agent: child });
	h.turn(owner, child);
	assert.deepEqual(names(child), []);
	for (const agent of [undefined, child, { ...h.main }])
		await assert.rejects(query.execute({}, { ...h.exec, agent }));
	for (const source of [
		{ ...owner, principal: { kind: "guest" } },
		{ kind: "goal" },
		{ kind: "user" },
	]) {
		h.turn(source);
		assert.deepEqual(names(h.main), []);
		await assert.rejects(query.execute({}, h.exec));
	}
});

test("the approval identifies the persisted target and accepts no unrelated options", async () => {
	const asks = [];
	const h = harness({}, async (req) => {
		asks.push(req);
		return "allowed-once";
	});
	for (const args of [
		{ ...resize, concurrency: 0 },
		{ ...resize, concurrency: 5 },
		{ ...resize, concurrency: 1.5 },
		{ ...resize, repository: "bad" },
		{ action: "kill" },
		{ action: "resume", concurrency: 1 },
	])
		await assert.rejects(h.call(args));
	const result = await h.call();
	assert.equal(result.concurrency, 4);
	assert.match(asks[0].reason, /acme\/project.*1 → 4/u);
	assert.match(asks[0].reason, /paused/);
	await h.call({ action: "stop_replenishing" });
	h.state.config.agentLimit = 3;
	await assert.rejects(h.call({ action: "resume" }));
	h.state.config.agentLimit = 4;
	await h.call({ action: "resume" });
	assert.equal(asks.length, 3);
	assert.match(asks[2].reason, /acme\/project.*4.*privileged Docker/);
	assert.deepEqual(h.writes, [
		{ patch: { concurrency: 4 }, revision: 3 },
		{ patch: { enabled: false }, revision: 4 },
		{ patch: { enabled: true }, revision: 5 },
	]);
});

test("missing approval, rejection, cancellation and unavailable channels never write", async () => {
	for (const outcome of [undefined, "rejected", "cancelled", "unavailable"]) {
		const h = harness({}, outcome && (async () => outcome));
		await assert.rejects(h.call());
		assert.deepEqual(h.writes, []);
	}
});

test("changes and unload abort pending approvals; even a late grant cannot write", async () => {
	for (const revoke of [
		(h) => h.refresh(),
		(h) => h.close(),
		(h) => h.turn({ ...owner, principal: { kind: "guest" } }),
	]) {
		const response = Promise.withResolvers();
		let signal;
		const h = harness({}, (req) => {
			signal = req.signal;
			return response.promise;
		});
		const pending = h.call();
		revoke(h);
		assert.equal(signal.aborted, true);
		response.resolve("allowed-once");
		await assert.rejects(pending);
		assert.deepEqual(h.writes, []);
	}
});

test("recheck revision and exact initiating driver after approval", async () => {
	for (const invalidate of [
		(h) => h.state.revision++,
		(h) => {
			h.ctx.agents.currentInitiator = () => undefined;
		},
	]) {
		const h = harness({}, async () => {
			invalidate(h);
			return "allowed-once";
		});
		await assert.rejects(h.call());
		assert.deepEqual(h.writes, []);
	}
});

test("the first model step sees owner tools before the prompt is committed but cannot call them yet", async () => {
	const h = harness();
	const event = h.events["session/event"];
	const { session } = h.main;
	event(session, { type: "turn/end" });
	h.main.inbox.nextTurn = [{ source: owner }];
	event(session, { type: "turn/start" });
	const query = h.registry.get(status, h.main);
	assert.ok(query);
	await assert.rejects(query.execute({}, h.exec));
	event(session, { type: "user/message", data: { source: owner } });
	assert.equal((await query.execute({}, h.exec)).repository, "acme/project");
	event(session, {
		type: "user/message",
		data: { source: { ...owner, principal: { kind: "guest" } } },
	});
	assert.equal(h.registry.get(status, h.main), undefined);
	await assert.rejects(query.execute({}, h.exec));
});
