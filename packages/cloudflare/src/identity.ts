import type { Context } from "@deepseek-ai/cordis";
import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins/admin";
import {
	accountPage,
	actionAllowed,
	loginPage,
	maxPasswordLength,
	minPasswordLength,
	page,
	readForm,
	redirect,
} from "./account-pages.ts";
import { isActiveSession } from "./admission.ts";
import type {} from "./http.ts";
import type { WorkbenchAdmission } from "./platform.ts";

interface Config {
	publicOrigin?: string;
	initialAdminEmail?: string;
	sessionSecretBinding?: string;
}

declare module "@deepseek-ai/cordis" {
	interface Context {
		workerIdentity: {
			authenticate(request: Request): Promise<WorkbenchAdmission | undefined>;
			admin(request: Request): Promise<AdminActions | Response>;
		};
		workerAdmin: { path: "/admin" };
	}
}

export const inject = ["workerEnv", "workerHttp", "workerWorkspaces"];

type MemberInput = { email: string; password: string; name: string };
export type AccountRow = {
	id: string;
	email: string;
	name: string;
	role?: string;
	banned?: boolean | null;
};
type AdminActions = {
	list(
		offset: number,
		limit: number,
	): Promise<{ users: AccountRow[]; total: number }>;
	create(input: MemberInput): Promise<unknown>;
	setDisabled(userId: string, disabled: boolean): Promise<boolean>;
};

const authPath = "/api/auth";
const isLoopback = (url: URL) =>
	["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

function fixedOrigin(value: unknown) {
	if (value === undefined) return;
	const url = typeof value === "string" ? URL.parse(value) : null;
	if (
		!url ||
		value !== url.origin ||
		(url.protocol !== "https:" &&
			!(url.protocol === "http:" && isLoopback(url))) ||
		(!url.hostname.startsWith("[") &&
			url.hostname
				.split(".")
				.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
	)
		throw new Error(
			"Identity publicOrigin must be one exact HTTPS origin (HTTP only on loopback)",
		);
	return url.origin;
}

function isD1(db: unknown): db is D1Database {
	return (
		typeof db === "object" &&
		db !== null &&
		"prepare" in db &&
		typeof db.prepare === "function" &&
		"batch" in db &&
		typeof db.batch === "function" &&
		"exec" in db &&
		typeof db.exec === "function"
	);
}

function createAuth(database: D1Database, secret: string, baseURL: string) {
	const secure = baseURL.startsWith("https:");
	return betterAuth({
		database,
		baseURL,
		basePath: authPath,
		secret,
		secrets: [{ version: 1, value: secret }],
		telemetry: { enabled: false },
		trustedOrigins: [baseURL],
		emailAndPassword: {
			enabled: true,
			disableSignUp: true,
			minPasswordLength,
			maxPasswordLength,
		},
		session: { disableSessionRefresh: true, cookieCache: { enabled: false } },
		advanced: {
			trustedProxyHeaders: false,
			useSecureCookies: false,
			cookiePrefix: "mtmh",
			defaultCookieAttributes: { secure, path: "/" },
			cookies: secure
				? { session_token: { name: "__Host-mtmh.session_token" } }
				: undefined,
			ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
		},
		rateLimit: {
			enabled: true,
			storage: "database",
			customRules: {
				"/sign-in/email": { window: 60, max: 8 },
				"/change-password": { window: 60, max: 8 },
			},
		},
		plugins: [admin({ defaultRole: "user", adminRoles: ["admin"] })],
	});
}

type Auth = ReturnType<typeof createAuth>;

function browserHeaders(request: Request) {
	const headers = new Headers();
	for (const name of [
		"cookie",
		"origin",
		"user-agent",
		"cf-connecting-ip",
		"sec-fetch-site",
		"sec-fetch-mode",
		"sec-fetch-dest",
	]) {
		const value = request.headers.get(name);
		if (value !== null) headers.set(name, value);
	}
	return headers;
}

function authPost(
	auth: Auth,
	request: Request,
	endpoint: "/sign-in/email" | "/change-password",
	body: Record<string, unknown>,
) {
	const headers = browserHeaders(request);
	headers.set("content-type", "application/json");
	return auth.handler(
		new Request(`${new URL(request.url).origin}${authPath}${endpoint}`, {
			method: "POST",
			headers,
			body: JSON.stringify(body),
		}),
	);
}

function retryAfter(response: Response) {
	const seconds = response.headers.get("x-retry-after");
	return seconds && /^\d+$/.test(seconds)
		? { "retry-after": seconds }
		: undefined;
}

function returnedCookies(headers: Headers) {
	return new Headers({
		cookie: headers
			.getSetCookie()
			.map((cookie) => cookie.split(";", 1)[0])
			.join("; "),
	});
}

export function apply(ctx: Context, config: Config = {}) {
	const { workerEnv, workerWorkspaces } = ctx;
	const configuredOrigin = fixedOrigin(config.publicOrigin);
	const { sessionSecretBinding } = config;
	if (
		typeof sessionSecretBinding !== "string" ||
		!/^[A-Z][A-Z0-9_]{0,63}$/.test(sessionSecretBinding) ||
		sessionSecretBinding === "IDENTITY_DB"
	)
		throw new Error("Invalid identity sessionSecretBinding");
	const db = workerEnv.IDENTITY_DB;
	const authSecret = workerEnv[sessionSecretBinding];
	if (!isD1(db))
		throw new Error("Identity requires the IDENTITY_DB D1 binding");
	if (typeof authSecret !== "string" || authSecret.length < 32)
		throw new Error(
			"Identity requires a session secret binding of at least 32 characters",
		);
	const database = db;
	const secret = authSecret;
	const { initialAdminEmail } = config;
	if (
		initialAdminEmail !== undefined &&
		(typeof initialAdminEmail !== "string" ||
			initialAdminEmail !== initialAdminEmail.toLowerCase() ||
			initialAdminEmail.length > 254 ||
			!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(initialAdminEmail))
	)
		throw new Error(
			"Identity initialAdminEmail must be a lowercase email address",
		);
	const fixed =
		configuredOrigin && createAuth(database, secret, configuredOrigin);

	function forRequest(request: Request) {
		const url = new URL(request.url);
		const origin = request.headers.get("origin");
		if (origin !== null && origin !== url.origin) return;
		if (configuredOrigin)
			return url.origin === configuredOrigin ? fixed : undefined;
		if (
			isLoopback(url) &&
			(url.protocol === "http:" || url.protocol === "https:")
		)
			return createAuth(database, secret, url.origin);
		return undefined;
	}

	async function verified(request: Request, auth = forRequest(request)) {
		const headers = browserHeaders(request);
		if (!auth || !headers.has("cookie")) return;
		const result = await auth.api.getSession({
			headers,
			query: { disableCookieCache: true, disableRefresh: true },
		});
		if (!result || result.user.banned || result.session.impersonatedBy != null)
			return;
		const { user, session } = result;
		const expiresAt = session.expiresAt.getTime();
		if (
			user.id !== session.userId ||
			!Number.isSafeInteger(expiresAt) ||
			expiresAt <= Date.now()
		)
			return;
		return {
			auth,
			headers,
			user,
			session,
			admission: { userId: user.id, sessionId: session.id, expiresAt },
		};
	}

	const identity: Context["workerIdentity"] = {
		async authenticate(request) {
			return (await verified(request))?.admission;
		},
		async admin(request) {
			const auth = forRequest(request);
			if (!auth) return page(request, "Forbidden", "", 403);
			const current = await verified(request, auth);
			if (!current) return redirect("/login");
			if (current.user.role !== "admin")
				return page(request, "Forbidden", "", 403);
			const {
				auth: { api },
				headers,
			} = current;
			return {
				list: (offset, limit) =>
					api.listUsers({
						headers,
						query: { offset, limit, sortBy: "email", sortDirection: "asc" },
					}),
				create: ({ email, password, name }) =>
					api.createUser({ headers, body: { email, password, name } }),
				async setDisabled(userId, disabled) {
					const target = await api.getUser({ headers, query: { id: userId } });
					if (target.role !== "user") return false;
					if (!disabled && !target.banned) return true;
					const body = { userId };
					if (disabled) {
						try {
							await api.banUser({ headers, body });
						} catch (error) {
							const banned = await database
								.prepare("SELECT banned FROM user WHERE id = ?")
								.bind(userId)
								.first<number>("banned");
							if (banned === 1) await workerWorkspaces.get(userId).revoke();
							throw error;
						}
					} else await api.revokeUserSessions({ headers, body });
					await workerWorkspaces.get(userId).revoke();
					if (!disabled) await api.unbanUser({ headers, body });
					return true;
				},
			};
		},
	};
	ctx.provide("workerIdentity", identity);

	function loginRevision(email: string) {
		return database
			.prepare(`SELECT u.updatedAt AS userUpdatedAt, a.updatedAt AS credentialUpdatedAt
			FROM user u JOIN account a ON a.userId = u.id AND a.accountId = u.id
			WHERE u.email = ? AND u.banned = 0 AND a.providerId = 'credential'`)
			.bind(email)
			.first<{ userUpdatedAt: string; credentialUpdatedAt: string }>();
	}

	async function login(request: Request, auth: Auth) {
		if (request.method === "GET" || request.method === "HEAD")
			return (await verified(request, auth))
				? redirect("/harness")
				: loginPage(request);
		if (request.method !== "POST")
			return page(request, "Method not allowed", "", 405, {
				allow: "GET, HEAD, POST",
			});
		const form = await readForm(request);
		if (form instanceof Response) return form;
		if (await verified(request, auth)) return redirect("/harness");
		const email = form.get("email")?.trim().toLowerCase();
		const password = form.get("password");
		if (
			!email ||
			email.length > 254 ||
			!password ||
			password.length > maxPasswordLength
		)
			return loginPage(request, "Email or password is incorrect.", 400);
		const before = await loginRevision(email);
		const result = await authPost(auth, request, "/sign-in/email", {
			email,
			password,
		});
		await result.body?.cancel();
		if (result.ok) {
			const after = await loginRevision(email);
			if (
				!before ||
				!after ||
				before.userUpdatedAt !== after.userUpdatedAt ||
				before.credentialUpdatedAt !== after.credentialUpdatedAt
			) {
				await auth.api.signOut({ headers: returnedCookies(result.headers) });
				return loginPage(request, "Sign in again to continue.", 401);
			}
			return redirect("/harness", result.headers, true);
		}
		if (result.status === 429)
			return loginPage(
				request,
				"Too many attempts. Try again later.",
				429,
				retryAfter(result),
			);
		if (result.status < 500)
			return loginPage(request, "Email or password is incorrect.", 401);
		return loginPage(request, "Sign in is unavailable. Try again later.", 503);
	}

	async function account(request: Request, auth: Auth) {
		if (request.method !== "GET" && request.method !== "HEAD")
			return page(request, "Method not allowed", "", 405, {
				allow: "GET, HEAD",
			});
		const current = await verified(request, auth);
		if (!current) return redirect("/login");
		return accountPage(
			request,
			current.user,
			current.user.role === "admin" ? ctx.get("workerAdmin")?.path : undefined,
		);
	}

	async function logout(request: Request, auth: Auth) {
		if (request.method !== "POST")
			return page(request, "Method not allowed", "", 405, { allow: "POST" });
		if (!actionAllowed(request)) return page(request, "Forbidden", "", 403);
		const current = await verified(request, auth);
		const result = await auth.api.signOut({
			headers: browserHeaders(request),
			asResponse: true,
		});
		await result.body?.cancel();
		if (
			!result.ok ||
			(current && (await isActiveSession(database, current.admission)))
		)
			return page(request, "Could not sign out", "<p>Try again.</p>", 503);
		if (current)
			await workerWorkspaces
				.get(current.admission.userId)
				.revoke(current.admission.sessionId);
		return redirect("/login", result.headers, true);
	}

	async function password(request: Request, auth: Auth) {
		if (request.method !== "POST")
			return page(request, "Method not allowed", "", 405, { allow: "POST" });
		const form = await readForm(request);
		if (form instanceof Response) return form;
		const current = await verified(request, auth);
		if (!current) return redirect("/login");
		const adminPath =
			current.user.role === "admin" ? ctx.get("workerAdmin")?.path : undefined;
		const currentPassword = form.get("currentPassword");
		const newPassword = form.get("newPassword");
		if (
			!currentPassword ||
			currentPassword.length > maxPasswordLength ||
			!newPassword ||
			newPassword.length < minPasswordLength ||
			newPassword.length > maxPasswordLength
		)
			return accountPage(
				request,
				current.user,
				adminPath,
				`Enter your current password and at least ${minPasswordLength} characters for the new password.`,
				400,
			);
		const changed = await authPost(auth, request, "/change-password", {
			currentPassword,
			newPassword,
			revokeOtherSessions: true,
		});
		await changed.body?.cancel();
		if (changed.status === 429)
			return accountPage(
				request,
				current.user,
				adminPath,
				"Too many attempts. Try again later.",
				429,
				retryAfter(changed),
			);
		if (changed.status >= 500) {
			if (
				!(await isActiveSession(database, current.admission).catch(() => false))
			)
				await workerWorkspaces.get(current.admission.userId).revoke();
			return page(
				request,
				"Could not change password",
				"<p>Sign in and try again.</p>",
				503,
			);
		}
		if (!changed.ok)
			return accountPage(
				request,
				current.user,
				adminPath,
				"Could not change the password. Check your current password and try again.",
				400,
			);
		const [cleared] = await Promise.all([
			auth.api.revokeSessions({
				headers: returnedCookies(changed.headers),
				asResponse: true,
			}),
			workerWorkspaces.get(current.admission.userId).revoke(),
		]);
		await cleared.body?.cancel();
		if (!cleared.ok)
			return page(
				request,
				"Password changed",
				'<p><a href="/login">Sign in with your new password.</a></p>',
				503,
			);
		return redirect("/login", cleared.headers, true);
	}

	ctx.effect(function* () {
		for (const [path, fetch] of [
			["/login", login],
			["/account", account],
			["/account/logout", logout],
			["/account/password", password],
		] as const) {
			yield ctx.workerHttp.register({
				kind: "exact",
				path,
				async fetch(request) {
					try {
						const auth = forRequest(request);
						return auth
							? await fetch(request, auth)
							: page(request, "Forbidden", "", 403);
					} catch {
						return page(
							request,
							"Account service unavailable",
							"<p>Try again.</p>",
							503,
						);
					}
				},
			});
		}
	});
}
