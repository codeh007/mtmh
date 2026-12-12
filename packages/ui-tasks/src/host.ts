import Schema from "@deepseek-ai/schemastery";

export const Config = Schema.object({
	sidebar: Schema.boolean().default(false).volatile(),
});

export function apply(): void {}
