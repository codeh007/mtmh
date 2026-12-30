import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { json } from "node:stream/consumers";
import { setTimeout } from "node:timers/promises";

const calls = {
	proposal: {
		name: "propose_preset",
		input: {
			id: "proofreader",
			name: "Proofreader",
			instructions: "Correct typos.",
			tools: ["todo"],
		},
	},
	proofreader: {
		name: "todo_write",
		input: { todos: [{ content: "Correct typos", status: "completed" }] },
	},
	runner: {
		name: "run_code",
		input: {
			code: "inspect(JSON.stringify(await tools.gh_runner_status({})))",
			description: "Check the runner pool status",
		},
	},
	attachment: {
		name: "run_code",
		input: {
			code: 'inspect(JSON.stringify(await tools.read_attachment({ name: "notes.txt" })))',
			description: "Read the attached notes",
		},
	},
};

export async function toolModel(scenario) {
	const call = {
		type: "tool_use",
		id: `${scenario}-smoke`,
		...calls[scenario],
	};
	const { promise: result, resolve, reject } = Promise.withResolvers();
	const offered = Promise.withResolvers();
	const server = createServer(async (request, response) => {
		try {
			const { messages, tools, system } = await json(request);
			if (tools?.length)
				offered.resolve({ names: tools.map((tool) => tool.name), system });
			const output = messages
				.flatMap((message) => message.content)
				.find(
					(block) =>
						block.type === "tool_result" && block.tool_use_id === call.id,
				);
			if (output) resolve(output);
			const invoke = !output && tools?.some((tool) => tool.name === call.name);
			response.writeHead(200, { "content-type": "text/event-stream" });
			for (const event of [
				{ type: "message_start", message: { usage: { input_tokens: 1 } } },
				{
					type: "content_block_start",
					index: 0,
					content_block: invoke ? call : { type: "text", text: "Done" },
				},
				{ type: "content_block_stop", index: 0 },
				{
					type: "message_delta",
					delta: { stop_reason: invoke ? "tool_use" : "end_turn" },
					usage: { output_tokens: 1 },
				},
				{ type: "message_stop" },
			])
				response.write(`data: ${JSON.stringify(event)}\n\n`);
			response.end();
		} catch (error) {
			response.writeHead(400).end();
			reject(error);
		}
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	return {
		url: `http://127.0.0.1:${server.address().port}`,
		scenario,
		offered: offered.promise,
		result,
		[Symbol.asyncDispose]: () => server[Symbol.asyncDispose](),
	};
}

export function rpcFor(page) {
	return async function rpc(method, args) {
		const response = await page.request.post(
			new URL(`/api/${method}`, page.url()).href,
			{
				failOnStatusCode: true,
				data: {
					type: "client-request",
					rpcId: crypto.randomUUID(),
					method,
					payload: { args },
				},
			},
		);
		const { result } = await response.json();
		assert(result.ok, `${method}: ${result.error?.message}`);
		return result.value;
	};
}

async function ask(rpc, sessionId, text, result) {
	await rpc("session/prompt", {
		request: {
			sessionId,
			requestId: crypto.randomUUID(),
			mode: "queue",
			content: [{ type: "text", text }],
		},
	});
	return toolOutput(result, text);
}

export async function toolOutput(result, text) {
	const output = await Promise.race([
		result,
		setTimeout(30_000, undefined, { ref: false }),
	]);
	assert(output, `No tool result for: ${text}`);
	assert.equal(output.is_error, false, JSON.stringify(output.content));
	return output;
}

export function programResult(output) {
	return JSON.parse(output.content[0].text.trimEnd().split("\n").at(-1));
}

export async function smokeRunnerStatus(page, model) {
	const rpc = rpcFor(page);
	const { sessionId, agentPreset } = await rpc("session/create", {
		request: {},
	});
	assert.equal(agentPreset, "ptc");
	const output = await ask(
		rpc,
		sessionId,
		"Check runner status.",
		model.result,
	);
	const status = programResult(output);
	assert.equal(status.repository, "octo/demo");
	assert.equal(status.concurrency, 2);
	assert.equal(status.enabled, false);
	assert.equal(status.online, 0);
	const { names, system } = await model.offered;
	assert.deepEqual(names, ["run_code"]);
	assert.match(JSON.stringify(system), /\bgh_runner_status\b/);
	assert.doesNotMatch(JSON.stringify(system), /\bgh_runner_manage\b/);
}

export async function smokePreset(page, { scenario: preset, result }) {
	const rpc = rpcFor(page);
	const roster = await rpc("agentPresets/list", {});
	assert(roster.presets.some(({ id, broken }) => id === preset && !broken));
	if (preset === "proofreader")
		assert(!roster.presets.some(({ id }) => id === "proposal"));
	const { sessionId, agentPreset } = await rpc("session/create", {
		request: { agentPreset: preset },
	});
	assert.equal(agentPreset, preset);
	const output = await ask(
		rpc,
		sessionId,
		preset === "proposal"
			? "Draft a proofreader with a todo list."
			: "Mark the typo correction as complete.",
		result,
	);
	if (preset === "proofreader") {
		const { values } = await rpc("session/projections", {
			request: { sessionId },
		});
		assert.deepEqual(values.todos, calls.proofreader.input.todos);
		return;
	}
	const draft = JSON.parse(output.content[0].text);
	assert.deepEqual(draft, {
		id: "preset-proofreader",
		name: "@deepseek-ai/dsh-agent-preset",
		config: {
			id: "proofreader",
			name: "Proofreader",
			plugins: [
				{
					id: "persona",
					name: "@deepseek-ai/dsh-persona",
					config: { prefix: "Correct typos." },
				},
				{
					id: "todo",
					name: "@deepseek-ai/dsh-tool-todo",
					config: { allowParallelInProgress: true },
				},
			],
		},
	});
	assert.deepEqual(await rpc("agentPresets/list", {}), roster);
	return draft;
}
