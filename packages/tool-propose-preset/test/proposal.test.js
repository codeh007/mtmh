import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "../src/index.ts";

const proposal = {
	id: "proofreader",
	name: "校对",
	instructions: " 检查错别字 ",
	tools: ["todo", "ask-user", "todo"],
};

function register(config) {
	let tool;
	apply({ tools: { register: (definition) => (tool = definition) } }, config);
	return tool;
}

test("a proposal trims instructions, deduplicates tools and refuses unavailable tools or invalid IDs", async () => {
	const tool = register({
		modules: { todo: "tasks", "ask-user": "questions" },
	});
	const entry = await tool.execute(proposal);
	const [persona, ...tools] = entry.config.plugins;
	assert.equal(persona.config.prefix, "检查错别字");
	assert.deepEqual(tools, [
		{ id: "todo", name: "tasks", config: { allowParallelInProgress: true } },
		{ id: "ask-user", name: "questions" },
	]);
	await assert.rejects(tool.execute({ ...proposal, tools: ["files"] }));
	await assert.rejects(tool.execute({ ...proposal, id: "Bad ID" }));
});

test("a host can offer its file tool in a proposal", async () => {
	const tool = register({ modules: { files: "@deepseek-ai/dsh-tool-fs" } });
	const entry = await tool.execute({ ...proposal, tools: ["files"] });
	assert.deepEqual(entry.config.plugins[1], {
		id: "files",
		name: "@deepseek-ai/dsh-tool-fs",
	});
});
