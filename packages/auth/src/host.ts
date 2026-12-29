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
import { page } from "./page.js";
import {
	type Account,
	accounts,
	disableForm,
	issue,
	lifetime,
	loginForm,
	matches,
	passwordRecord,
	profile,
	resetForm,
	sessionKey,
} from "./state.js";

declare module "@deepseek-ai/dsh-typert-protocol" {
	interface PrincipalMap {
		"mtmh-member": { readonly kind: "mtmh-member"; readonly id: string };
	}
}
export const inject = [
	"webServer",
	"connection",
	"connection:authentication",
	"storageDomain",
	"remoteAccess",
];
const cookie = "mtmh-session";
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
export async function apply(ctx: Context) {
	let users: KvTable<string, Account> | undefined;
	const peers = new Map<string, PeerScope>();
	const connection = ctx.connection as unknown as HostConnectionHandle;
	function resolve(request: ConnectionTrustRequest) {
		const key = readKey(request);
		if (!key || !users) return;
		for (const [, user] of users.entries()) {
			const session = user.sessions.find((item) => item.key === key);
			if (!user.disabled && session && session.expires > Date.now())
				return { user, key, expires: session.expires };
		}
		return;
	}
	function authenticate(request: ConnectionTrustRequest) {
		const current = resolve(request);
		if (!current) return;
		const { user, key, expires } = current;
		const cached = peers.get(key);
		if (cached && !cached.signal.aborted) return cached;
		const peer = connection.createPeer({
			principal: user.admin
				? { kind: "owner" }
				: { kind: "mtmh-member", id: user.id },
			interactions: "answer",
		});
		peers.set(key, peer);
		const timer = setTimeout(
			() => {
				void peer.dispose();
			},
			Math.max(0, expires - Date.now()),
		);
		peer.signal.addEventListener(
			"abort",
			() => {
				clearTimeout(timer);
				if (peers.get(key) === peer) peers.delete(key);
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
			const path = req.url?.split("?", 1)[0];
			if (
				(req.method === "GET" || req.method === "HEAD") &&
				users?.size &&
				path === "/" &&
				!resolve(req)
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
			if (!user || user.disabled || user.admin) return [];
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
	const all = () => Array.from(table.entries(), ([, user]) => user);
	if (
		table.size &&
		(all().filter((user) => user?.admin && !user.disabled).length !== 1 ||
			Array.from(table.entries()).some(
				([key, user]) => !user || key !== user.id,
			))
	) {
		ctx.logger.error("Invalid account store. Access remains blocked.");
		return;
	}
	users = table;
	let queue = Promise.resolve();
	const attempts = new Map<string, { count: number; until: number }>();
	async function save(user: Account) {
		const previous = table.get(user.id);
		await table.put(user.id, user);
		const revoked = previous?.sessions.filter(
			({ key }) => !user.sessions.some((item) => item.key === key),
		);
		if (revoked?.length)
			await Promise.all(revoked.map(({ key }) => peers.get(key)?.dispose()));
	}
	async function change(
		action: string,
		req: IncomingMessage,
		res: ServerResponse,
		peer: PeerScope | undefined,
		body: unknown,
		secure: boolean,
	) {
		const current = resolve(req);
		const active = table.size > 0;
		const fail = (status: number, error: string) => send(res, status, error);
		if (action === "activate" && active)
			return fail(409, "Accounts are already enabled.");
		if (
			action !== "login" &&
			(!peer || peer.signal.aborted || (active && !current))
		)
			return fail(401, "Sign in again.");
		const setCookie = (value: string, age: number) =>
			res.setHeader(
				"set-cookie",
				`${cookie}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`,
			);
		if (action === "logout") {
			if (!current) return fail(401, "Sign in first.");
			await save({
				...current.user,
				sessions: current.user.sessions.filter(
					(item) => item.key !== current.key,
				),
			});
			setCookie("", 0);
		} else {
			if (
				action !== "login" &&
				(peer?.principal.kind !== "owner" || (active && !current?.user.admin))
			)
				return fail(403, "An administrator is required.");
			if (!active && action !== "activate")
				return fail(403, "The owner must enable accounts first.");
			if (action === "disable" || action === "reset") {
				const form = (action === "disable" ? disableForm : resetForm).safeParse(
					body,
				);
				if (!form.success) return fail(400, "Check the user and password.");
				const user = table.get(form.data.id);
				if (!user) return fail(404, "Unknown account.");
				if ("disabled" in form.data) {
					if (user.admin)
						return fail(403, "The administrator cannot be disabled.");
					await save({ ...user, disabled: form.data.disabled, sessions: [] });
				} else {
					await save({
						...user,
						...(await passwordRecord(form.data.password)),
					});
					if (current?.user.id === user.id) setCookie("", 0);
				}
			} else {
				const form = loginForm.safeParse(body);
				if (!form.success)
					return fail(
						400,
						"Enter a valid email and a password of 12–128 characters.",
					);
				const { email, password } = form.data;
				let user = all().find((item) => item.email === email);
				if (action === "login") {
					const id = user?.id ?? "unknown";
					const attempt = attempts.get(id);
					const now = Date.now();
					if (attempt && attempt.until > now && attempt.count >= 8)
						return fail(429, "Try again in one minute.");
					if (!(await matches(password, user)) || !user) {
						attempts.set(
							id,
							attempt && attempt.until > now
								? { ...attempt, count: attempt.count + 1 }
								: { count: 1, until: now + 60000 },
						);
						return fail(401, "Email or password not recognized.");
					}
					attempts.delete(id);
				} else {
					if (user) return fail(409, "That email is already in use.");
					user = {
						id: crypto.randomUUID(),
						email,
						admin: action === "activate",
						disabled: false,
						...(await passwordRecord(password)),
					};
					if (peer?.signal.aborted) return fail(401, "Sign in again.");
				}
				if (action === "users") await save(user);
				else {
					const next = issue(user);
					await save(next.user);
					if (action === "activate") {
						for (const close of initialSockets) close();
						initialSockets.clear();
					}
					setCookie(next.token, lifetime);
				}
			}
		}
		send(res, 200, { ok: true });
	}
	for (const action of [
		"login",
		"manage",
		"status",
		"activate",
		"users",
		"reset",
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
					(action === "login" || action === "manage")
				) {
					res.setHeader("content-type", "text/html; charset=utf-8");
					res.writeHead(200);
					res.end(page());
					return;
				}
				if (action === "status" && req.method === "GET") {
					const current = resolve(req);
					if (!table.size && peer?.principal.kind !== "owner")
						return send(res, 403, "An owner is required.");
					if (table.size && !current) return send(res, 401, "Sign in again.");
					return send(res, 200, {
						active: table.size > 0,
						user: current && profile(current.user),
						users: current?.user.admin ? all().map(profile) : undefined,
					});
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
				auth: action === "login" ? "anonymous" : "required",
				handler,
			}),
		);
	}
}
