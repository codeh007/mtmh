import type {
	AccountIdentity,
	AccountNavigationHost,
	AccountSettingsHost,
} from "../session.js";

declare module "@deepseek-ai/cordis" {
	interface Context {
		gomtmIdentity: AccountIdentity;
		gomtmAccountOwner: { ownerId: string; signal: AbortSignal };
		gomtmAccountSettings: AccountSettingsHost;
		gomtmAccountNavigation: AccountNavigationHost;
	}
}
