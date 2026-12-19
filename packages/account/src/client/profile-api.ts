import { z } from "zod";
import type { Requests } from "./requests.js";

const provider = z.enum(["github", "google"]);
export type SocialProvider = z.infer<typeof provider>;

type Verification = { action: "send" } | { action: "verify"; code: string };

const accounts = z.object({
	providers: z.array(
		z.object({ provider, enabled: z.boolean(), linked: z.boolean() }),
	),
});

const memoryGrants = z.object({
	items: z.array(
		z.object({
			id: z.string(),
			clientId: z.string(),
			clientName: z.string(),
			resource: z.string(),
			scope: z.literal("memories:read"),
			createdAt: z.string(),
		}),
	),
});
const profile = z.object({ displayName: z.string().nullable() });
const redirect = z.object({ redirectUrl: z.string() });
const ok = z.object({ ok: z.literal(true) });
const socialPath = "/api/account/social";
const grantsPath = "/api/identity/memory-grants";

export function createProfileApi({ request }: Requests) {
	return {
		updateProfile: (displayName: string) =>
			request("/api/account/profile", profile, {
				method: "PUT",
				body: { displayName },
			}),
		verifyEmail: (body: Verification) =>
			request("/api/account/email-verification", ok, { method: "POST", body }),
		updatePassword: (body: { currentPassword: string; password: string }) =>
			request("/api/account/password", ok, { method: "PUT", body }),
		listSocialAccounts: (signal: AbortSignal) =>
			request(socialPath, accounts, { signal }),
		linkAccount: (provider: SocialProvider) =>
			request(socialPath, redirect, { method: "POST", body: { provider } }),
		unlinkAccount: (provider: SocialProvider) =>
			request(`${socialPath}/${provider}`, ok, { method: "DELETE" }),
		listMemoryGrants: (signal: AbortSignal) =>
			request(grantsPath, memoryGrants, { signal }),
		revokeGrant: (id: string) =>
			request(`${grantsPath}/${encodeURIComponent(id)}`, ok, {
				method: "DELETE",
			}),
	};
}

export type ProfileApi = ReturnType<typeof createProfileApi>;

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
