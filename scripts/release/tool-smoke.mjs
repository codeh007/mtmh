import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { json } from "node:stream/consumers";
import { setTimeout } from "node:timers/promises";

export async function toolModel() {
	const call = {
		type: "tool_use",
		id: "runner-smoke",
		name: "run_code",
		input: {
			code: "inspect(JSON.stringify(await tools.gh_runner_status({})))",
			description: "Check the runner pool status",
		},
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

export async function smokeRunnerStatus(page, model) {
	const rpc = rpcFor(page);
	const { sessionId, agentPreset } = await rpc("session/create", {
		request: {},
	});
	assert.equal(agentPreset, "ptc");
	const text = "Check runner status.";
	await rpc("session/prompt", {
		request: {
			sessionId,
			requestId: crypto.randomUUID(),
			mode: "queue",
			content: [{ type: "text", text }],
		},
	});
	const output = await Promise.race([
		model.result,
		setTimeout(30_000, undefined, { ref: false }),
	]);
	assert(output, `No tool result for: ${text}`);
	assert.equal(output.is_error, false, JSON.stringify(output.content));
	const status = JSON.parse(
		output.content[0].text.trimEnd().split("\n").at(-1),
	);
	assert.equal(status.repository, "octo/demo");
	assert.equal(status.concurrency, 2);
	assert.equal(status.enabled, false);
	assert.equal(status.online, 0);
	const { names, system } = await model.offered;
	assert.deepEqual(names, ["run_code"]);
	assert.match(JSON.stringify(system), /\bgh_runner_status\b/);
	assert.doesNotMatch(JSON.stringify(system), /\bgh_runner_manage\b/);
}
