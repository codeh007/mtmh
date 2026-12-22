import type { Plugin } from "@deepseek-ai/cordis";
import type { EntryOptions } from "@deepseek-ai/cordis-plugin-loader";

export declare const bundles: string[];
export declare const rows: EntryOptions[];
export declare const editable: string[];
export declare function modules(
	providers: Record<string, Plugin>,
): Record<string, unknown>;
export declare const descriptors: Record<string, unknown>;
