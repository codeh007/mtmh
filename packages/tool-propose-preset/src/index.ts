import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-tools";
import { z } from "zod";

const moduleName = z.string().trim().min(1);
const moduleNames = z.strictObject({
	persona: moduleName.default("@deepseek-ai/dsh-persona"),
	"ask-user": moduleName.default("@deepseek-ai/dsh-tool-ask-user"),
	todo: moduleName.default("@deepseek-ai/dsh-tool-todo"),
	files: moduleName.optional(),
});

export interface Config {
	saveInstructions?: string;
	modules?: {
		persona?: string;
		"ask-user"?: string;
		todo?: string;
		files?: string;
	};
}

export const inject: ["tools"] = ["tools"];

export function apply(ctx: Context, config: Config = {}): void {
	const modules = moduleNames.parse(config.modules ?? {});
	const tools = z.enum(
		modules.files ? ["files", "ask-user", "todo"] : ["ask-user", "todo"],
	);
	const proposal = z.strictObject({
		id: z
			.string()
			.max(64)
			.regex(/^[a-z][a-z0-9-]*$/u),
		name: z.string().trim().min(1).max(100),
		instructions: z.string().trim().min(1).max(8000),
		tools: z.array(tools).max(3),
	});

	ctx.tools.register({
		name: "propose_preset",
		description:
			"Propose a reusable conversation preset as one native profile entry. Choose a stable unused id, a name in the user's language, instructions, and only the requested tools (usually none). " +
			"Show the entry for review. This tool does not modify the profile. " +
			(config.saveInstructions ??
				"To enable an approved entry, append it to an insert list in the profile's cordis.patch.yml and preserve existing patches."),
		parameters: proposal.toJSONSchema(),
		output: {
			schema: { type: "object" },
			render: (_args, value) => [{ type: "text", text: JSON.stringify(value) }],
		},
		async execute(args) {
			const { id, name, instructions, tools } = proposal.parse(args);
			return {
				id: `preset-${id}`,
				name: "@deepseek-ai/dsh-agent-preset",
				config: {
					id,
					name,
					plugins: [
						{
							id: "persona",
							name: modules.persona,
							config: { prefix: instructions },
						},
						...Array.from(new Set(tools), (tool) =>
							tool === "todo"
								? {
										id: tool,
										name: modules.todo,
										config: { allowParallelInProgress: true },
									}
								: { id: tool, name: modules[tool] },
						),
					],
				},
			};
		},
	});
}
