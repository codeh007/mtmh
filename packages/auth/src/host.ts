import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remote-access";
import type {
	ConnectionTrustRequest,
	HostConnectionHandle,
} from "@deepseek-ai/dsh-client-connection";
import type { WebRoute } from "@deepseek-ai/dsh-host-webserver";
import type { KvTable } from "@deepseek-ai/dsh-storage-domain";
import type { PeerScope } from "@deepseek-ai/dsh-typert-protocol";
import { page } from "./page.ts";
import {
	type Account,
	accounts,
	disableForm,
	type Entry,
	inviteForm,
	isAccount,
	issue,
	lifetime,
	loginForm,
	matches,
	passwordForm,
	passwordRecord,
	profile,
	registerForm,
	revokeForm,
	sessionKey,
} from "./state.ts";

declare module "@deepseek-ai/dsh-typert-protocol" {
	interface PrincipalMap {
		"mtmh-member": { readonly kind: "mtmh-member"; readonly id: string };
	}
}

type Identity = {
	accountId: string;
	loginId: string;
	expiresAt: number;
	admin: boolean;
};
declare module "@deepseek-ai/cordis" {
	interface Events {
		"webserver/accounts"(
			lookup?: PeerScope | string,
		):
			| { state: "unavailable" | "inactive" }
			| { state: "active"; ownerId: string; identity?: Identity };
		"webserver/accounts-revoked"(event: {
			accountId: string;
			loginIds: string[];
			disabled: boolean;
		}): Promise<void>;
	}
}

export const inject = [
	"webServer",
	"connection",
	"connection:authentication",
	"storageDomain",
	"remoteAccess",
];

function readKey({ headers }: ConnectionTrustRequest) {
	const value =
		headers instanceof Headers ? headers.get("cookie") : headers.cookie;
	if (typeof value !== "string") return;
	const token = /(?:^|;\s*)mtmh-session=([0-9a-f]{64})(?:;|$)/.exec(value)?.[1];
	return token && sessionKey(token);
}
function send(res: ServerResponse, status: number, body: unknown) {
	res.setHeader("content-type", "application/json; charset=utf-8");
	res.writeHead(status);
	res.end(JSON.stringify(typeof body === "string" ? { error: body } : body));
}
async function input(req: IncomingMessage) {
	const decoder = new TextDecoder("utf-8", { fatal: true });
	let text = "";
	for await (const chunk of req) {
		text +=
			typeof chunk === "string"
				? chunk
				: decoder.decode(chunk, { stream: true });
		if (text.length > 4096) throw new Error("Request too large");
	}
	return JSON.parse(text + decoder.decode()) as unknown;
}

async function prepare(table: KvTable<string, Entry>) {
	const emails = new Set<string>();
	const keys = new Set<string>();
	const logins = new Set<string>();
	let owner: Account | undefined;
	for (const [id, entry] of table.entries()) {
		if (entry.id !== id || emails.has(entry.email)) return false;
		emails.add(entry.email);
		if ("invitation" in entry) {
			if (keys.has(entry.invitation)) return false;
			keys.add(entry.invitation);
			continue;
		}
		if (entry.admin) {
			if (owner || entry.disabled) return false;
			owner = entry;
		}
		for (const { key, loginId } of entry.sessions) {
			if (keys.has(key) || (loginId ? logins.has(loginId) : entry.registered))
				return false;
			keys.add(key);
			if (loginId) logins.add(loginId);
		}
	}
	if (!owner) return !table.size;
	if (owner.sessions.some((s) => !s.loginId)) {
		const sessions = owner.sessions.map((s) => ({
			...s,
			loginId: s.loginId ?? crypto.randomUUID(),
		}));
		await table.put(owner.id, { ...owner, sessions });
	}
	return true;
}

export async function apply(ctx: Context) {
	let users: KvTable<string, Entry> | undefined;
	const peers = new Map<string, PeerScope>();
	const connection = ctx.connection as unknown as HostConnectionHandle;
	function resolve(lookup: { key: string } | { login: string | PeerScope }) {
		if (!users) return;
		for (const [, user] of users.entries()) {
			if (!isAccount(user) || user.disabled) continue;
			for (const { key, expires, loginId } of user.sessions) {
				if (!loginId || expires <= Date.now()) continue;
				if (
					"key" in lookup
						? key === lookup.key
						: typeof lookup.login === "string"
							? loginId === lookup.login
							: !lookup.login.signal.aborted &&
								peers.get(loginId) === lookup.login
				)
					return { user, loginId, expiresAt: expires };
			}
		}
		return;
	}
	function session(request: ConnectionTrustRequest) {
		const key = readKey(request);
		return key ? resolve({ key }) : undefined;
	}
	ctx.on("webserver/accounts", (lookup) => {
		try {
			if (!users) return { state: "unavailable" };
			if (!users.size) return { state: "inactive" };
			const owner = Array.from(users.entries()).find(
				([, user]) => "admin" in user && user.admin && !user.disabled,
			);
			if (!owner) return { state: "unavailable" };
			const ownerId = owner[0];
			const current = lookup && resolve({ login: lookup });
			if (!current) return { state: "active", ownerId };
			const { user, loginId, expiresAt } = current;
			return {
				state: "active",
				ownerId,
				identity: { accountId: user.id, loginId, expiresAt, admin: user.admin },
			};
		} catch {
			return { state: "unavailable" };
		}
	});
	function authenticate(request: ConnectionTrustRequest) {
		const current = session(request);
		if (!current) return;
		const { user, loginId, expiresAt } = current;
		const cached = peers.get(loginId);
		if (cached && !cached.signal.aborted) return cached;
		const peer = connection.createPeer({
			principal: user.admin
				? { kind: "owner" }
				: { kind: "mtmh-member", id: user.id },
			interactions: "answer",
		});
		peers.set(loginId, peer);
		const timer = setTimeout(
			() => {
				void peer.dispose();
			},
			Math.max(0, expiresAt - Date.now()),
		);
		peer.signal.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
				if (peers.get(loginId) === peer) peers.delete(loginId);
			},
			{ once: true },
		);
		return peer;
	}
	connection.authentication.register({ authenticate });
	const initialSockets = new Set<() => void>();
	ctx.on(
		"webserver/upgrade",
		async (_req, socket, _head, peer, next) => {
			if (users && !users.size && peer?.principal.kind === "owner") {
				const close = () => {
					socket.destroy();
				};
				initialSockets.add(close);
				socket.once("close", () => initialSockets.delete(close));
			}
			await next();
		},
		{ prepend: true },
	);
	ctx.on(
		"webserver/authorize",
		(request, policy) => {
			const rootAnonymous =
				policy === "anonymous" && request.url.pathname === "/";
			if (policy !== "required" && !rootAnonymous) return;
			try {
				if (!users) return { kind: "deny", status: 503 };
				if (!users.size) return;
				const facts = { ...request, url: request.url.href };
				const peer = authenticate(facts);
				const verified = connection.admit(facts);
				if ("rejection" in verified) {
					if (rootAnonymous && verified.rejection === 401)
						return { kind: "allow" };
					return { kind: "deny", status: verified.rejection };
				}
				if (!peer) return { kind: "deny", status: 401 };
				return { kind: "allow", peer };
			} catch {
				return { kind: "deny", status: 503 };
			}
		},
		{ prepend: true },
	);
	ctx.on(
		"webserver/request",
		async (req, res, next) => {
			if (
				(req.method === "GET" || req.method === "HEAD") &&
				req.url?.split("?", 1)[0] === "/" &&
				users?.size &&
				!session(req)
			) {
				res.writeHead(303, {
					location: "/auth/login",
					"cache-control": "no-store",
				});
				res.end();
				return;
			}
			await next();
		},
		{ prepend: true },
	);
	ctx.remoteAccess.registerPolicy("mtmh-member", {
		bindings(principal) {
			const user = users?.get(principal.id);
			if (!isAccount(user) || user.disabled || user.admin) return [];
			return [
				{
					resource: { kind: "global" },
					role: {
						name: "members",
						resource: "global",
						actions: [
							"session/list",
							"session/control",
							"workspace/follow",
							"commands/list",
							"models/catalog",
							"llm/listProviders",
						],
					},
				},
			];
		},
	});
	const domain = await ctx.storageDomain.open(accounts).catch(() => undefined);
	if (!domain) {
		ctx.logger.error("Account storage unavailable. Access remains blocked.");
		return;
	}
	ctx.effect(() => async () => {
		users = undefined;
		await Promise.all(Array.from(peers.values(), (peer) => peer.dispose()));
		await domain.close();
	});
	const table = domain.table("users");
	if (!(await prepare(table).catch(() => false))) {
		ctx.logger.error("Invalid account store. Access remains blocked.");
		return;
	}
	users = table;
	const all = () => Array.from(table.entries(), ([, user]) => user);
	let queue = Promise.resolve();
	const attempts = new Map<string, { count: number; until: number }>();
	async function save(user: Account) {
		const previous = table.get(user.id);
		await table.put(user.id, user);
		if (!isAccount(previous)) return;
		const loginIds = previous.sessions.flatMap(({ loginId }) =>
			loginId && !user.sessions.some((s) => s.loginId === loginId)
				? [loginId]
				: [],
		);
		if (loginIds.length || user.disabled)
			await Promise.all([
				...loginIds.map((id) => peers.get(id)?.dispose()),
				ctx.serial("webserver/accounts-revoked", {
					accountId: user.id,
					loginIds,
					disabled: user.disabled,
				}),
			]);
	}
	async function verify(password: string, user?: Account) {
		const id = user?.id ?? "unknown";
		const attempt = attempts.get(id);
		const now = Date.now();
		if (attempt && attempt.until > now && attempt.count >= 8) return 429;
		if (!(await matches(password, user))) {
			attempts.set(
				id,
				attempt && attempt.until > now
					? { ...attempt, count: attempt.count + 1 }
					: { count: 1, until: now + 60000 },
			);
			return 401;
		}
		attempts.delete(id);
		return;
	}
	async function change(
		action: string,
		req: IncomingMessage,
		res: ServerResponse,
		peer: PeerScope | undefined,
		body: unknown,
		secure: boolean,
	) {
		const fail = (status: number, error: string) => send(res, status, error);
		const setCookie = (value: string, age: number) =>
			res.setHeader(
				"set-cookie",
				`mtmh-session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`,
			);
		const active = table.size > 0;
		if (!users) return fail(503, "Account service unavailable.");
		if (action !== "activate" && !active)
			return fail(403, "The owner must enable accounts first.");
		if (action === "activate" && active)
			return fail(409, "Accounts are already enabled.");
		const invalid = "Enter a valid email and a password of 12–128 characters.";
		const stale = "Your sign-in has changed. Open account management again.";
		let signIn: Account | undefined;
		if (action === "login" || action === "activate") {
			const form = loginForm.safeParse(body);
			if (!form.success) return fail(400, invalid);
			const { email, password } = form.data;
			if (action === "activate") {
				if (peer?.principal.kind !== "owner")
					return fail(403, "An owner is required.");
				signIn = {
					id: crypto.randomUUID(),
					email,
					admin: true,
					disabled: false,
					...(await passwordRecord(password)),
				};
				if (peer.signal.aborted) return fail(401, stale);
			} else {
				const user = all().find((u) => u.email === email);
				signIn = isAccount(user) ? user : undefined;
				const error = await verify(password, signIn);
				if (error || !signIn)
					return fail(
						error ?? 401,
						error === 429
							? "Try again in one minute."
							: "Email or password not recognized.",
					);
			}
		} else if (action === "register") {
			const form = registerForm.safeParse(body);
			if (!form.success)
				return fail(
					400,
					"Enter the invitation code and a password of 12–128 characters.",
				);
			const digest = sessionKey(form.data.code);
			const pending = all().find(
				(row) => "invitation" in row && row.invitation === digest,
			);
			const invalidCode = "Invalid or expired invitation.";
			if (
				!pending ||
				!("invitation" in pending) ||
				pending.expiresAt <= Date.now()
			)
				return fail(400, invalidCode);
			const { id, email } = pending;
			if (all().some((u) => u.id !== id && u.email === email))
				return fail(409, "That email is already in use.");
			signIn = {
				id,
				email,
				admin: false,
				registered: true,
				disabled: false,
				...(await passwordRecord(form.data.password)),
			};
			if (pending.expiresAt <= Date.now()) return fail(400, invalidCode);
		} else {
			const current = session(req);
			if (
				!current ||
				!peer ||
				peer.signal.aborted ||
				current.loginId !== req.headers["x-mtm-login"] ||
				peers.get(current.loginId) !== peer
			)
				return fail(401, stale);
			const { user, loginId } = current;
			if (action === "logout" || action === "password") {
				if (action === "password") {
					const form = passwordForm.safeParse(body);
					if (!form.success)
						return fail(
							400,
							"Enter your current password and a new password of 12–128 characters.",
						);
					const error = await verify(form.data.currentPassword, user);
					if (error)
						return fail(
							error,
							error === 429
								? "Try again in one minute."
								: "Incorrect current password.",
						);
					const record = await passwordRecord(form.data.password);
					if (peer.signal.aborted || current.expiresAt <= Date.now())
						return fail(401, stale);
					await save({ ...user, ...record });
				} else {
					await save({
						...user,
						sessions: user.sessions.filter((s) => s.loginId !== loginId),
					});
				}
				setCookie("", 0);
			} else {
				if (!user.admin || peer.principal.kind !== "owner")
					return fail(403, "An administrator is required.");
				if (action === "invite") {
					const form = inviteForm.safeParse(body);
					if (!form.success) return fail(400, "Enter a valid email.");
					const { email } = form.data;
					const existing = all().find((item) => item.email === email);
					if (existing) {
						if (!("invitation" in existing) || existing.expiresAt > Date.now())
							return fail(409, "That email is already in use.");
						await table.delete(existing.id);
					}
					const id = crypto.randomUUID();
					const code = randomBytes(32).toString("hex");
					const expiresAt = Date.now() + 86400000;
					await table.put(id, {
						id,
						email,
						invitation: sessionKey(code),
						expiresAt,
					});
					return send(res, 200, { id, code, expiresAt });
				}
				if (action === "revoke") {
					const form = revokeForm.safeParse(body);
					if (!form.success) return fail(400, "Check the invitation.");
					const pending = table.get(form.data.id);
					if (!pending || !("invitation" in pending))
						return fail(404, "Unknown invitation.");
					await table.delete(pending.id);
				} else {
					const form = disableForm.safeParse(body);
					if (!form.success) return fail(400, "Check the account.");
					const target = table.get(form.data.id);
					if (!isAccount(target)) return fail(404, "Unknown account.");
					if (target.admin)
						return fail(403, "The administrator cannot be disabled.");
					if (form.data.disabled || target.disabled)
						await save({
							...target,
							disabled: form.data.disabled,
							sessions: [],
						});
				}
			}
		}
		if (signIn) {
			const next = issue(signIn);
			await save(next.user);
			if (action === "activate") {
				for (const close of initialSockets) close();
				initialSockets.clear();
			}
			setCookie(next.token, lifetime);
		}
		send(res, 200, { ok: true });
	}
	for (const action of [
		"login",
		"manage",
		"status",
		"activate",
		"register",
		"invite",
		"revoke",
		"password",
		"disable",
		"logout",
	]) {
		const handler: WebRoute["handler"] = async (req, res, peer) => {
			res.setHeader("cache-control", "no-store");
			res.setHeader("x-content-type-options", "nosniff");
			res.setHeader("referrer-policy", "no-referrer");
			res.setHeader(
				"content-security-policy",
				"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
			);
			try {
				if (
					req.method === "GET" &&
					(action === "login" || action === "manage" || action === "status")
				) {
					const current = session(req);
					if (action !== "login") {
						if (!table.size && peer?.principal.kind !== "owner")
							return send(res, 403, "An owner is required.");
						const loginId =
							action === "manage"
								? new URL(req.url ?? "", "http://localhost").searchParams.get(
										"loginId",
									)
								: req.headers["x-mtm-login"];
						if (
							(table.size && !current) ||
							(action === "manage" && table.size && !loginId) ||
							(loginId != null && loginId !== current?.loginId)
						)
							return send(res, 401, "Sign in again.");
					}
					if (action === "status") {
						const entries = current?.user.admin ? all() : undefined;
						return send(res, 200, {
							active: table.size > 0,
							user: current && {
								...profile(current.user),
								loginId: current.loginId,
								expiresAt: current.expiresAt,
							},
							users: entries?.flatMap((u) =>
								"invitation" in u
									? []
									: [
											isAccount(u)
												? profile(u)
												: { ...profile(u), disabled: true, locked: true },
										],
							),
							invites: entries?.flatMap((u) =>
								"invitation" in u
									? [{ id: u.id, email: u.email, expiresAt: u.expiresAt }]
									: [],
							),
						});
					}
					res.setHeader("content-type", "text/html; charset=utf-8");
					res.writeHead(200);
					res.end(
						page(
							action === "login" ? "login" : (current?.loginId ?? "activate"),
						),
					);
					return;
				}
				if (req.method !== "POST" || action === "manage" || action === "status")
					return send(res, 405, "Method not allowed.");
				const host = req.headers.host;
				let secure = false;
				try {
					const origin = new URL(req.headers.origin ?? "");
					if (
						!host ||
						(origin.protocol !== "http:" && origin.protocol !== "https:") ||
						new URL(`${origin.protocol}//${host}`).host !== origin.host
					)
						return send(res, 403, "Use this site to submit your request.");
					secure = origin.protocol === "https:";
				} catch {
					return send(res, 403, "Use this site to submit your request.");
				}
				if (
					req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !==
					"application/json"
				)
					return send(res, 415, "Expected a JSON request.");
				const body = await input(req).catch(() => null);
				if (!body) return send(res, 400, "Invalid request.");
				const operation = queue.then(() =>
					change(action, req, res, peer, body, secure),
				);
				queue = operation.catch(() => {});
				await operation;
			} catch {
				send(res, 503, "Account service unavailable.");
			}
		};
		ctx.effect(() =>
			ctx.webServer.register({
				kind: "exact",
				path: `/auth/${action}`,
				auth:
					action === "login" || action === "register"
						? "anonymous"
						: "required",
				handler,
			}),
		);
	}
}
