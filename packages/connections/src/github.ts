import { createHash } from "node:crypto";
import { z } from "zod";

const nonempty = z.string().min(1);
const positiveInteger = z.int().positive();
const permanentCredential = z.strictObject({ accessToken: nonempty });
const rotatingCredential = permanentCredential.extend({
	refreshToken: nonempty,
	expiresAt: positiveInteger,
	refreshExpiresAt: positiveInteger,
	clientId: nonempty,
	generation: z.uuid(),
});
export const githubCredentialSchema = z.union([
	permanentCredential,
	rotatingCredential,
]);
export type GitHubCredential = z.infer<typeof githubCredentialSchema>;
export type RotatingCredential = z.infer<typeof rotatingCredential>;
export const isRotatingCredential = (
	credential: GitHubCredential,
): credential is RotatingCredential => "generation" in credential;

export type GitHubApp = {
	client_id: string;
	client_secret: string;
	slug: string;
};
type GitHubRefresh =
	| { credential: RotatingCredential }
	| { code: "connection_reauthorization_required"; status: 409 }
	| { code: "github_unavailable"; status: 502 }
	| { code: "github_timeout"; status: 504 };

const permanentToken = z.object({
	access_token: nonempty,
	expires_in: z.never().optional(),
	refresh_token: z.never().optional(),
	refresh_token_expires_in: z.never().optional(),
	error: z.never().optional(),
});
const rotatingToken = permanentToken.extend({
	expires_in: positiveInteger,
	refresh_token: nonempty,
	refresh_token_expires_in: positiveInteger,
});
const tokenError = z.object({ error: z.string().regex(/^[a-z_]{1,100}$/) });
const parseRotatingCredential = (
	body: unknown,
	clientId: string,
	now: number,
) => {
	const { data } = rotatingToken.safeParse(body);
	return (
		data &&
		rotatingCredential.safeParse({
			accessToken: data.access_token,
			refreshToken: data.refresh_token,
			expiresAt: now + data.expires_in * 1000,
			refreshExpiresAt: now + data.refresh_token_expires_in * 1000,
			clientId,
			generation: crypto.randomUUID(),
		}).data
	);
};
const user = z.object({
	id: z.number().int().safe().positive(),
	login: z.string().min(1),
});
export function createGitHubProvider({
	callbackUrl,
	fetch,
	now,
	userAgent,
}: {
	callbackUrl: string;
	fetch: typeof globalThis.fetch;
	now: () => number;
	userAgent: string;
}) {
	const githubHeaders = {
		Accept: "application/vnd.github+json",
		"User-Agent": userAgent,
		"X-GitHub-Api-Version": "2026-03-10",
	};

	const tokenRequest = (
		app: GitHubApp,
		fields: Record<string, string>,
		signal: AbortSignal,
	) =>
		fetch("https://github.com/login/oauth/access_token", {
			method: "POST",
			redirect: "manual",
			headers: { Accept: "application/json" },
			body: new URLSearchParams({
				client_id: app.client_id,
				client_secret: app.client_secret,
				...fields,
			}),
			signal,
		});

	return {
		api: "https://api.github.com",
		headers: githubHeaders,
		authorize(clientId: string, state: string, verifier: string) {
			const url = new URL("https://github.com/login/oauth/authorize");
			url.search = new URLSearchParams({
				client_id: clientId,
				redirect_uri: callbackUrl,
				state,
				code_challenge: createHash("sha256")
					.update(verifier)
					.digest("base64url"),
				code_challenge_method: "S256",
				prompt: "select_account",
				scope: "offline_access",
			}).toString();
			return url.href;
		},
		async exchange(app: GitHubApp, code: string, verifier: string) {
			const signal = AbortSignal.timeout(10_000);
			const issuedAt = now();
			const response = await tokenRequest(
				app,
				{ code, redirect_uri: callbackUrl, code_verifier: verifier },
				signal,
			);
			const body: unknown = response.ok
				? await response.json()
				: await response.json().catch(() => null);
			const permanent = response.ok && permanentToken.safeParse(body).data;
			const credential =
				response.ok &&
				(permanent
					? { accessToken: permanent.access_token }
					: parseRotatingCredential(body, app.client_id, issuedAt));
			if (!credential) {
				console.error("github_authorization_failed", {
					githubError: tokenError.safeParse(body).data?.error,
				});
				return { error: "github_authorization_failed" } as const;
			}
			const profile = await fetch("https://api.github.com/user", {
				signal,
				redirect: "manual",
				headers: {
					...githubHeaders,
					Authorization: `Bearer ${credential.accessToken}`,
				},
			});
			if (!profile.ok) return { error: "github_authorization_failed" } as const;
			const identity = user.parse(await profile.json());
			return {
				external_id: String(identity.id),
				display_name: identity.login,
				credential,
			};
		},
		async refresh(
			app: GitHubApp,
			credential: RotatingCredential,
		): Promise<GitHubRefresh> {
			if (app.client_id !== credential.clientId)
				return { code: "connection_reauthorization_required", status: 409 };
			const signal = AbortSignal.timeout(10_000);
			try {
				const issuedAt = now();
				const response = await tokenRequest(
					app,
					{
						grant_type: "refresh_token",
						refresh_token: credential.refreshToken,
					},
					signal,
				);
				if (response.status === 504)
					return { code: "github_timeout", status: 504 };
				if (response.ok || response.status === 400 || response.status === 401) {
					const body: unknown = await response.json();
					if (tokenError.safeParse(body).data?.error === "bad_refresh_token")
						return { code: "connection_reauthorization_required", status: 409 };
					const rotated =
						response.ok &&
						parseRotatingCredential(body, app.client_id, issuedAt);
					if (
						rotated &&
						rotated.accessToken !== credential.accessToken &&
						rotated.refreshToken !== credential.refreshToken
					)
						return { credential: rotated };
				}
			} catch {
				if (signal.aborted) return { code: "github_timeout", status: 504 };
			}
			return { code: "github_unavailable", status: 502 };
		},
		async revoke(app: GitHubApp, credential: GitHubCredential) {
			if (
				isRotatingCredential(credential) &&
				app.client_id !== credential.clientId
			)
				return;
			const response = await fetch(
				`https://api.github.com/applications/${encodeURIComponent(app.client_id)}/token`,
				{
					method: "DELETE",
					signal: AbortSignal.timeout(10000),
					redirect: "manual",
					headers: {
						...githubHeaders,
						"Content-Type": "application/json",
						Authorization: `Basic ${btoa(`${app.client_id}:${app.client_secret}`)}`,
					},
					body: JSON.stringify({ access_token: credential.accessToken }),
				},
			);
			if (!response.ok) throw new Error("github_revocation_failed");
		},
	};
}
