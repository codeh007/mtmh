export type SocialProvider = "github" | "google";

type Verification = { action: "send" } | { action: "verify"; code: string };

type SocialAccount = {
	provider: SocialProvider;
	enabled: boolean;
	linked: boolean;
};

type MemoryGrant = {
	id: string;
	clientId: string;
	clientName: string;
	resource: string;
	scope: "memories:read";
	createdAt: string;
};

export interface ProfileApi {
	updateProfile(displayName: string): Promise<void>;
	verifyEmail(body: Verification): Promise<void>;
	updatePassword(body: {
		currentPassword: string;
		password: string;
	}): Promise<void>;
	listSocialAccounts(
		signal: AbortSignal,
	): Promise<{ providers: SocialAccount[] }>;
	linkAccount(provider: SocialProvider): Promise<{ redirectUrl: string }>;
	unlinkAccount(provider: SocialProvider): Promise<void>;
	listMemoryGrants(signal: AbortSignal): Promise<{ items: MemoryGrant[] }>;
	revokeGrant(id: string): Promise<void>;
}

const destinations = {
	github: "https://github.com/login/oauth/authorize",
	google: "https://accounts.google.com/o/oauth2/v2/auth",
} satisfies Record<SocialProvider, string>;

export function socialAuthorizationUrl(
	provider: SocialProvider,
	redirectUrl: string,
) {
	const target = new URL(redirectUrl);
	if (
		target.username ||
		target.password ||
		target.origin + target.pathname !== destinations[provider]
	) {
		throw new Error("Unexpected account authorization destination");
	}
	return target.href;
}
