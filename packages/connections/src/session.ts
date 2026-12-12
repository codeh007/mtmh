import type {} from "@deepseek-ai/cordis";

export interface GomtmSession {
	fetch(input: string, init?: RequestInit): Promise<Response>;
	readonly signal: AbortSignal;
}

declare module "@deepseek-ai/cordis" {
	interface Context {
		gomtmSession: GomtmSession;
	}
}
