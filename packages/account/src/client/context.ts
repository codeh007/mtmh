import type { AccountIdentity, GomtmSession } from "../session.js";

declare module "@deepseek-ai/cordis" {
	interface Context {
		gomtmIdentity: AccountIdentity;
		gomtmAccountOwner: { ownerId: string; signal: AbortSignal };
		gomtmSession: GomtmSession;
	}
}
