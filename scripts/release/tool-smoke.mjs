import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { json } from "node:stream/consumers";
import { setTimeout } from "node:timers/promises";

const proposal = {
	type: "tool_use",
	id: "preset-smoke",
	name: "propose_preset",
	input: {
		id: "proofreader",
		name: "Proofreader",
		instructions: "Correct typos.",
		tools: ["todo"],
	},
};

export async function toolModel(call = proposal) {
	const { promise: result, resolve, reject } = Promise.withResolvers();
	const offered = Promise.withResolvers();
	const server = createServer(async (request, response) => {
		try {
			const { messages, tools } = await json(request);
			if (tools?.length) offered.resolve(tools.map((tool) => tool.name));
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
	const output = await Promise.race([
		result,
		setTimeout(30_000, undefined, { ref: false }),
	]);
	assert(output, `No tool result for: ${text}`);
	assert.equal(output.is_error, false, JSON.stringify(output.content));
	return JSON.parse(output.content[0].text);
}

export async function smokeRunnerStatus(page, model) {
	const rpc = rpcFor(page);
	const { sessionId } = await rpc("session/create", { request: {} });
	const status = await ask(
		rpc,
		sessionId,
		"Check runner status.",
		model.result,
	);
	assert.equal(status.repository, "octo/demo");
	assert.equal(status.concurrency, 2);
	assert.equal(status.enabled, false);
	assert.equal(status.online, 0);
	assert(!(await model.offered).includes("gh_runner_manage"));
}

export async function smokePreset(page, result) {
	const rpc = rpcFor(page);
	const roster = await rpc("agentPresets/list", {});
	assert(roster.presets.some(({ id, broken }) => id === "proposal" && !broken));
	const { sessionId, agentPreset } = await rpc("session/create", {
		request: { agentPreset: "proposal" },
	});
	assert.equal(agentPreset, "proposal");
	const draft = await ask(
		rpc,
		sessionId,
		"Draft a proofreader with a todo list.",
		result,
	);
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
}
