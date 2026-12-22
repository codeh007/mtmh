import type { Context } from "@deepseek-ai/cordis";

export interface Config {
	saveInstructions?: string;
	modules?: {
		persona?: string;
		"ask-user"?: string;
		todo?: string;
		files?: string;
	};
}

export declare const inject: ["tools"];
export declare function apply(ctx: Context, config?: Config): void;
