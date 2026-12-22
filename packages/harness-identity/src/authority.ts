import { DurableObject } from "cloudflare:workers";
import {
	createHash,
	randomBytes,
	scryptSync,
	timingSafeEqual,
} from "node:crypto";
import {
	account,
	login,
	type Member,
	page,
	type Site,
	setup,
} from "./pages.ts";

type Grant = {
	space: string;
	session: string;
	expires: number;
	generation: number;
	manage: boolean;
	actions: string[];
};
type Result = { response: Response; revoked?: string; session?: string };
type Session = Member & {
	session: string;
	expires: number;
	generation: number;
};

const cookie = "__Host-mtm-session";
const lifetime = 7 * 24 * 60 * 60;
const digest = (token: string) =>
	createHash("sha256").update(token).digest("hex");
const verifier = (password: string, salt: string) =>
	scryptSync(password, salt, 32, { N: 16384, r: 8, p: 5 });

function hashPassword(password: string) {
	const salt = randomBytes(16).toString("hex");
	return [salt, Uint8Array.from(verifier(password, salt)).buffer] as const;
}

function redirect(token?: string, saved?: "profile" | "password") {
	const location = saved ? `/access?saved=${saved}` : "/access";
	const headers = new Headers({
		location,
		"cache-control": "private, no-store",
	});
	if (token !== undefined)
		headers.set(
			"set-cookie",
			`${cookie}=${token}; Path=/; Max-Age=${token ? lifetime : 0}; HttpOnly; Secure; SameSite=Strict`,
		);
	return new Response(null, { status: 303, headers });
}

function error(status: number, text: string) {
	return page(
		text,
		'<a href="/access">Return to account &amp; access</a>',
		status,
	);
}

async function fields(request: Request) {
	if (
		request.headers
			.get("content-type")
			?.split(";", 1)[0]
			.trim()
			.toLowerCase() !== "application/x-www-form-urlencoded"
	)
		return;
	const bytes = new Uint8Array(8192);
	let offset = 0;
	if (request.body) {
		for await (const block of request.body) {
			if (offset + block.length > bytes.length) return;
			bytes.set(block, offset);
			offset += block.length;
		}
	}
	const data = new URLSearchParams(
		new TextDecoder().decode(bytes.subarray(0, offset)),
	);
	if (new Set(data.keys()).size !== data.size) return;
	return data;
}

function validPassword(password: string | null): password is string {
	return (
		!!password &&
		password.length >= 8 &&
		password.length <= 128 &&
		!!password.trim()
	);
}

function credentials(data: URLSearchParams) {
	const username = data.get("username");
	const password = data.get("password");
	if (!username || !/^[a-zA-Z0-9._-]{3,64}$/.test(username)) return;
	if (!validPassword(password)) return;
	return { username: username.toLowerCase(), password };
}

export class Authority extends DurableObject<unknown> {
	readonly #sql = this.ctx.storage.sql;

	constructor(state: DurableObjectState, env: unknown) {
		super(state, env);
		this.#sql.exec(`
      CREATE TABLE IF NOT EXISTS users (
        space TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, verifier BLOB NOT NULL,
        manage INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, generation INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS sessions (
        digest TEXT PRIMARY KEY, session TEXT UNIQUE NOT NULL, space TEXT NOT NULL REFERENCES users(space), expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS session_space ON sessions(space, expires);
      CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
      CREATE TABLE IF NOT EXISTS permissions (
        space TEXT NOT NULL REFERENCES users(space), scope TEXT NOT NULL, PRIMARY KEY(space, scope)
      );
    `);
	}

	ready(): boolean {
		return (
			!!this.ctx.storage.kv.get("claimed") &&
			!!this.#sql
				.exec("SELECT 1 FROM users WHERE manage AND enabled LIMIT 1")
				.toArray().length
		);
	}

	#create(username: string, password: string, admin: boolean) {
		this.#sql.exec(
			"INSERT INTO users(space, username, salt, verifier, manage) VALUES (?, ?, ?, ?, ?)",
			crypto.randomUUID(),
			username,
			...hashPassword(password),
			Number(admin),
		);
	}

	async bootstrap(request: Request, attempt: string): Promise<Response> {
		if (!attempt) return error(400, "Missing confirmation");
		const data = await fields(request);
		const claimed = this.ctx.storage.kv.get<string>("claimed");
		if (claimed)
			return claimed === attempt && this.ready()
				? redirect()
				: error(409, "Site already initialized");
		const input = data && credentials(data);
		if (!input) return error(400, "Choose a valid username and password");
		if (this.#sql.exec("SELECT 1 FROM users LIMIT 1").toArray().length)
			return error(409, "Site is not empty");
		this.ctx.storage.transactionSync(() => {
			this.#create(input.username, input.password, true);
			this.ctx.storage.kv.put("claimed", attempt);
		});
		return redirect();
	}

	#session(request: Request) {
		const tokens = (request.headers.get("cookie") ?? "")
			.split(";")
			.map((part) => part.trim())
			.filter((part) => part.startsWith(`${cookie}=`));
		if (tokens.length !== 1) return;
		const token = tokens[0].slice(cookie.length + 1);
		if (!/^[a-f0-9]{64}$/.test(token)) return;
		return this.#sql
			.exec<Session>(
				`SELECT space, username, enabled, manage, generation, session, expires FROM sessions JOIN users USING(space)
       WHERE digest = ? AND expires > ? AND enabled`,
				digest(token),
				Date.now(),
			)
			.toArray()[0];
	}

	#actions(space: string) {
		return this.#sql
			.exec<{ scope: string }>(
				"SELECT scope FROM permissions WHERE space = ?",
				space,
			)
			.toArray()
			.map(({ scope }) => scope);
	}

	async authenticate(request: Request): Promise<Grant | null> {
		const current = this.#session(request);
		if (!current) return null;
		const { space, session, expires, generation, manage } = current;
		return {
			space,
			session,
			expires,
			generation,
			manage: !!manage,
			actions: this.#actions(space),
		};
	}

	valid(space: string, generation: number, session?: string): boolean {
		return (
			this.#sql
				.exec(
					`SELECT 1 FROM users JOIN sessions USING(space) WHERE space = ? AND generation = ? AND enabled AND expires > ? AND (? IS NULL OR session = ?) LIMIT 1`,
					space,
					generation,
					Date.now(),
					session ?? null,
					session ?? null,
				)
				.toArray().length === 1
		);
	}

	#verify(username: string, password: string) {
		const { kv } = this.ctx.storage;
		const now = Date.now();
		const attempts = (
			kv.get<{ username: string; at: number }[]>("attempts") ?? []
		).filter(({ at }) => at > now - 60_000);
		if (
			attempts.length >= 40 ||
			attempts.filter((item) => item.username === username).length >= 8
		)
			return error(429, "Too many attempts. Try again in a minute.");
		kv.put("attempts", [...attempts, { username, at: now }]);
		const user = this.#sql
			.exec<{
				space: string;
				enabled: number;
				salt: string;
				verifier: ArrayBuffer;
			}>(
				"SELECT space, enabled, salt, verifier FROM users WHERE username = ?",
				username,
			)
			.toArray()[0];
		const actual = verifier(password, user?.salt ?? "0".repeat(32));
		const matches = timingSafeEqual(
			actual,
			new Uint8Array(user?.verifier ?? new ArrayBuffer(32)),
		);
		return matches && user?.enabled ? user.space : undefined;
	}

	#signIn(data: URLSearchParams) {
		const input = credentials(data);
		if (!input) return login(true);
		const space = this.#verify(input.username, input.password);
		if (typeof space !== "string") return space ?? login(true);
		const now = Date.now();
		const token = randomBytes(32).toString("hex");
		this.ctx.storage.transactionSync(() => {
			this.#sql.exec("DELETE FROM sessions WHERE expires <= ?", now);
			this.#sql.exec(
				`UPDATE users SET generation = generation + 1
         WHERE space = ? AND NOT EXISTS (SELECT 1 FROM sessions WHERE space = users.space)`,
				space,
			);
			this.#sql.exec(
				"INSERT INTO sessions VALUES (?, ?, ?, ?)",
				digest(token),
				crypto.randomUUID(),
				space,
				now + lifetime * 1000,
			);
		});
		return redirect(token);
	}

	#changePassword(current: Session, data: URLSearchParams): Result {
		const previous = data.get("currentPassword");
		const next = data.get("newPassword");
		if (data.size !== 2 || !validPassword(next))
			return { response: error(400, "Choose a password of 8–128 characters") };
		const space =
			validPassword(previous) && this.#verify(current.username, previous);
		if (space instanceof Response) return { response: space };
		if (space !== current.space)
			return { response: error(400, "Incorrect current password") };
		if (next === previous)
			return { response: error(400, "Choose a different password") };
		this.ctx.storage.transactionSync(() => {
			this.#sql.exec(
				"UPDATE users SET salt = ?, verifier = ?, generation = generation + 1 WHERE space = ?",
				...hashPassword(next),
				space,
			);
			this.#sql.exec(
				"DELETE FROM sessions WHERE space = ? AND session != ?",
				space,
				current.session,
			);
		});
		return { response: redirect(undefined, "password"), revoked: space };
	}

	async handle(request: Request, info: Site): Promise<Result> {
		const { pathname, origin, searchParams } = new URL(request.url);
		if (request.method === "GET" && pathname === "/access") {
			if (!info.active) return { response: setup(origin, info) };
			const current = this.#session(request);
			if (!current) return { response: login() };
			const users = this.#sql
				.exec<Member & { scopes: string }>(
					`SELECT space, username, enabled, manage,
         (SELECT json_group_array(scope) FROM permissions WHERE space = users.space) AS scopes
         FROM users WHERE ? OR space = ? ORDER BY username`,
					current.manage,
					current.space,
				)
				.toArray()
				.map(({ scopes, ...member }) => ({
					...member,
					grants: new Set<string>(JSON.parse(scopes)),
				}));
			const displayName =
				this.ctx.storage.kv.get<string>(`displayName:${current.space}`) ??
				current.username;
			return {
				response: account(
					current,
					info,
					users,
					displayName,
					searchParams.get("saved"),
				),
			};
		}
		if (!info.active || request.method !== "POST")
			return { response: error(404, "Not found") };
		if (request.headers.get("origin") !== origin)
			return { response: error(403, "Invalid origin") };
		const data = await fields(request);
		if (!data) return { response: error(400, "Invalid form") };
		const current = this.#session(request);
		if (pathname === "/access/login")
			return {
				response: current
					? error(409, "Sign out before switching accounts")
					: this.#signIn(data),
			};
		if (!current) return { response: error(401, "Sign in to continue") };
		if (pathname === "/access/profile") {
			const displayName = data.get("displayName")?.trim();
			if (
				data.size !== 1 ||
				!displayName ||
				displayName.length > 64 ||
				/\p{Cc}/u.test(displayName)
			)
				return {
					response: error(400, "Choose a display name of 1–64 characters"),
				};
			this.ctx.storage.kv.put(`displayName:${current.space}`, displayName);
			return { response: redirect(undefined, "profile") };
		}
		if (pathname === "/access/password")
			return this.#changePassword(current, data);
		if (pathname === "/access/logout") {
			this.ctx.storage.transactionSync(() => {
				this.#sql.exec(
					"DELETE FROM sessions WHERE session = ?",
					current.session,
				);
				this.#sql.exec("DELETE FROM sessions WHERE expires <= ?", Date.now());
				this.#sql.exec(
					`UPDATE users SET generation = generation + 1
           WHERE space = ? AND NOT EXISTS (SELECT 1 FROM sessions WHERE space = users.space)`,
					current.space,
				);
			});
			const active = this.#sql
				.exec(
					"SELECT 1 FROM sessions WHERE space = ? AND expires > ? LIMIT 1",
					current.space,
					Date.now(),
				)
				.toArray().length;
			return active
				? { response: redirect(""), session: current.session }
				: { response: redirect(""), revoked: current.space };
		}
		if (!current.manage)
			return { response: error(403, "Administrator required") };
		const username = data.get("username")?.toLowerCase();
		if (!username) return { response: error(400, "Username required") };
		const user = this.#sql
			.exec<Member>(
				"SELECT space, username, enabled, manage FROM users WHERE username = ?",
				username,
			)
			.toArray()[0];
		if (pathname === "/access/create") {
			const input = credentials(data);
			if (!input)
				return { response: error(400, "Choose a valid username and password") };
			if (user) return { response: error(409, "Username taken") };
			this.#create(username, input.password, false);
			return { response: redirect() };
		}
		if (!user) return { response: error(404, "Account not found") };
		return this.ctx.storage.transactionSync(() =>
			this.#change(pathname, user, data, info),
		);
	}

	#change(
		path: string,
		user: Member,
		data: URLSearchParams,
		info: Site,
	): Result {
		const { space } = user;
		if (path === "/access/role") {
			const role = data.get("role");
			if (role !== "admin" && role !== "member")
				return { response: error(400, "Invalid role") };
			const manage = Number(role === "admin");
			if (manage === user.manage) return { response: redirect() };
			if (!user.enabled)
				return { response: error(409, "Enable the account first") };
			if (
				!manage &&
				!this.#sql
					.exec(
						"SELECT 1 FROM users WHERE manage AND enabled AND space != ? LIMIT 1",
						space,
					)
					.toArray().length
			)
				return {
					response: error(409, "At least one administrator is required"),
				};
			this.#sql.exec(
				"UPDATE users SET manage = ? WHERE space = ?",
				manage,
				space,
			);
		} else if (path === "/access/status") {
			const status = data.get("status");
			if (status !== "active" && status !== "disabled")
				return { response: error(400, "Invalid status") };
			const enabled = Number(status === "active");
			if (enabled === user.enabled) return { response: redirect() };
			if (user.manage)
				return { response: error(409, "Demote the administrator first") };
			this.#sql.exec(
				"UPDATE users SET enabled = ? WHERE space = ?",
				enabled,
				space,
			);
			if (!enabled)
				this.#sql.exec("DELETE FROM sessions WHERE space = ?", space);
		} else if (path === "/access/grant") {
			const action = data.get("action");
			const scope = data.get("scope");
			const allowed = data.get("allowed");
			if (allowed !== "1" && allowed !== "0")
				return { response: error(400, "Invalid permission") };
			if (
				!action ||
				!scope ||
				!info.actions.includes(action) ||
				info.scopes[action] !== scope
			)
				return { response: error(409, "Plugin changed. Reload permissions.") };
			if (user.manage || !user.enabled)
				return { response: error(409, "Choose an active member") };
			const changed =
				allowed === "1"
					? this.#sql.exec(
							"INSERT OR IGNORE INTO permissions VALUES (?, ?)",
							space,
							scope,
						)
					: this.#sql.exec(
							"DELETE FROM permissions WHERE space = ? AND scope = ?",
							space,
							scope,
						);
			if (!changed.rowsWritten) return { response: redirect() };
		} else return { response: error(404, "Not found") };
		this.#sql.exec(
			"UPDATE users SET generation = generation + 1 WHERE space = ?",
			space,
		);
		return { response: redirect(), revoked: space };
	}
}
