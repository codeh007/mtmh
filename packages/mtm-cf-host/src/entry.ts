import { DurableObject } from "cloudflare:workers";
import { REMOTE_STREAM_MUX_PATH as mux } from "@deepseek-ai/dsh-api-gateway/stream-protocol";
import { authority, type Claim, type Grant, type Scope } from "./access.ts";
import { reserve, reserveConfiguration } from "./budget.ts";
import { child, type Environment } from "./child.ts";
import type { HarnessRpc, Props } from "./harness.ts";
import { binaryUploadPath } from "./mux.ts";
import {
	managementActions,
	type PatchRow,
	type Profile,
	plan,
	readActions,
} from "./plugins.ts";
import {
	asset,
	ClientDependencyError,
	catalog,
	checkArtifact,
	compose,
	page,
	permissions,
	prepareExtension,
	prepareProfile,
} from "./release.ts";
import { extensionPath } from "./resources.ts";
import { type Connection, Sockets } from "./sockets.ts";

type Composition = Awaited<ReturnType<typeof compose>>;
type HostMark = {
	space: string;
	revision: number;
	generation: number;
	session?: string;
	expires?: number;
	manage?: boolean;
	actions?: string[];
};
type AuthorityBackup = { name: string; digest: string };
const site = "shared";
const failure = (status: number, message = "Workbench unavailable") =>
	new Response(message, { status, headers: { "cache-control": "no-store" } });
const redirect = () =>
	new Response(null, {
		status: 303,
		headers: { location: "/access", "cache-control": "no-store" },
	});
const facet = (space: string) =>
	space === site ? "harness" : `harness:${space}`;
const credentials = (request: Request) =>
	new Request(request.url, { headers: request.headers });
const restricted = ({ authority }: Profile) => !!authority && !authority.active;
const canManage = (grant: Grant | null, pending: Profile["pending"]) =>
	!pending && (!grant || grant.manage);

function officialBrand(config: Record<string, unknown> = {}) {
	if (
		!config ||
		typeof config !== "object" ||
		Array.isArray(config) ||
		Object.entries(config).some(
			([key, value]) =>
				key !== "ui-brand-official" || typeof value !== "boolean",
		)
	)
		throw new Error("Expected only the boolean ui-brand-official setting");
	return config["ui-brand-official"] !== false;
}

function browserId(request: Request) {
	return request.headers
		.get("cookie")
		?.match(/(?:^|;\s*)__Host-mtm=([\da-f-]{36})(?:;|$)/)?.[1];
}

function serialize({ revision, ...profile }: Profile) {
	const data = JSON.stringify(profile);
	if (data.length > 65536) throw new Error("Plugin profile exceeds site limit");
	return data;
}

export class Workbench extends DurableObject<Environment> {
	readonly #hosts = new Map<
		string,
		{ host: HarnessRpc; ready: Promise<void> }
	>();
	readonly #sockets = new Sockets(
		this.env.SOCKETS,
		(scope) => this.#attached(scope),
		(scope) => this.valid(scope),
		(promise) => this.ctx.waitUntil(promise),
	);
	#release?: Promise<Composition>;
	#profile!: Profile;
	readonly #starting = this.#start();
	#preparing = false;
	#changing?: Promise<void>;
	#inFlight = 0;
	#drained?: () => void;

	#finished() {
		if (--this.#inFlight === 0) this.#drained?.();
	}

	async valid({ space, revision, generation, session }: Scope) {
		await this.#starting;
		const profile = this.#profile;
		if (revision !== profile.revision || this.ctx.storage.kv.get("claim"))
			return false;
		if (!profile.authority) return space === site;
		return (
			profile.authority.active &&
			space !== site &&
			(await authority(this.env, profile).valid(space, generation, session)) &&
			this.#profile.revision === revision
		);
	}

	async allow(scope: Scope, method?: string, path?: string) {
		if (method && path) {
			const allowed =
				method === "GET"
					? /\/models$/
					: /\/(chat\/completions|responses|messages|models\/[^/]+:streamGenerateContent)$/;
			if (!["GET", "POST"].includes(method) || !allowed.test(path))
				return false;
		}
		return this.valid(scope);
	}

	send(scope: Scope, id: string, text: string) {
		return this.#sockets.send(scope, id, text);
	}

	prepareExtension(source: string, origin: string) {
		return prepareExtension(source, origin);
	}

	#composition(profile: Profile) {
		this.#release ??= compose(this.env.CATALOG, profile).catch((error) => {
			this.#release = undefined;
			throw error;
		});
		return this.#release;
	}

	async #attached(scope: Scope) {
		const held = this.#hosts.get(scope.space);
		if (held) return held.host;
		const mark = this.ctx.storage.kv.get<HostMark>(facet(scope.space));
		if (
			!mark ||
			mark.revision !== scope.revision ||
			mark.generation !== scope.generation
		)
			throw new Error("Host is no longer active");
		const profile = this.#profile;
		const release = await this.#composition(profile);
		const grant =
			mark.space === site
				? null
				: {
						space: mark.space,
						generation: mark.generation,
						session: mark.session ?? "",
						expires: mark.expires ?? 0,
						manage: mark.manage ?? false,
						actions: mark.actions ?? [],
					};
		const host = this.#mount(profile, release, grant);
		const ready = this.#sockets.resume(mark.space, host);
		this.#hosts.set(mark.space, { host, ready });
		await ready;
		return host;
	}

	async #revoke(space: string) {
		this.#sockets.reset(space);
		await this.env.CHILD.change([["abort", facet(space)]]);
		this.ctx.storage.kv.delete(facet(space));
		this.#hosts.delete(space);
	}

	#mount(
		{ pending, ...profile }: Profile,
		release: Composition,
		grant: Grant | null,
		check = false,
	) {
		const scope = {
			space: grant?.space ?? site,
			generation: grant?.generation ?? 0,
			revision: profile.revision,
		};
		const name = check ? "check" : facet(scope.space);
		const actions = Object.keys(release.scopes).filter(
			(action) =>
				!grant ||
				grant.manage ||
				grant.actions.includes(release.scopes[action]),
		);
		return child<HarnessRpc>(this.env, name, async () => ({
			mainModule: "harness.js",
			className: "Harness",
			modules: await release.modules(),
			...(!check && { scope, namespace: scope.space }),
			props: {
				PROFILE: profile,
				GRAPH: release.graph,
				managementActions: canManage(grant, pending)
					? managementActions
					: readActions,
				grant: grant && {
					space: scope.space,
					generation: scope.generation,
					manage: grant.manage,
					actions,
				},
			} satisfies Props,
		}));
	}

	async ready(
		mode: "trial" | "activate" | "resume",
		rows?: readonly PatchRow[],
		config?: Record<string, unknown>,
	) {
		const stored = await this.#starting;
		if (mode === "resume") return;
		const patch = mode === "trial" && rows;
		const next = patch
			? await prepareProfile(
					this.env.CATALOG,
					{ ...this.#profile, brand: officialBrand(config) },
					patch,
				)
			: this.#profile;
		const profile = patch ? serialize(next) : stored;
		const { pending, ...base } = next;
		const target =
			mode === "trial" && pending && next.authority && !next.authority.active
				? await prepareProfile(
						this.env.CATALOG,
						{
							...base,
							authority: { name: next.authority.name, active: true },
						},
						pending,
					)
				: next;
		const release =
			target === this.#profile
				? await this.#composition(target)
				: await compose(this.env.CATALOG, target);
		const presets = await this.#preflight(target, release, mode);
		return mode === "trial"
			? {
					profile,
					candidate: JSON.stringify(presets),
					restricted: restricted(next),
				}
			: undefined;
	}

	async drain(presets?: string) {
		await this.#starting;
		if (this.#preparing || this.#changing || this.ctx.storage.kv.get("claim"))
			return "Workbench busy";
		return this.#drain(presets ? JSON.parse(presets) : undefined);
	}

	resume(connections: { id: string; data: Connection }[]) {
		return this.#sockets.restore(connections);
	}

	async #live(profile: Profile, release: Composition, grant: Grant | null) {
		const space = grant?.space ?? site;
		const generation = grant?.generation ?? 0;
		const key = facet(space);
		const mark = this.ctx.storage.kv.get<HostMark>(key);
		if (
			!mark ||
			mark.revision !== profile.revision ||
			mark.generation !== generation
		) {
			await this.#revoke(space);
			this.ctx.storage.kv.put(key, {
				space,
				revision: profile.revision,
				generation,
				...(grant && {
					session: grant.session,
					expires: grant.expires,
					manage: grant.manage,
					actions: grant.actions,
				}),
			} satisfies HostMark);
		}
		let held = this.#hosts.get(space);
		if (!held) {
			const host = this.#mount(profile, release, grant);
			held = { host, ready: this.#sockets.resume(space, host) };
			this.#hosts.set(space, held);
		}
		try {
			await held.ready;
			return held.host;
		} catch (error) {
			if (this.#hosts.get(space) === held) await this.#revoke(space);
			throw error;
		}
	}

	async #start() {
		const { kv } = this.ctx.storage;
		const { profile, revision } = await this.env.CATALOG.current();
		this.#profile = {
			...(profile ? JSON.parse(profile) : { installed: {} }),
			revision,
		};
		if (!!this.#profile.protectedOrigin !== !!this.#profile.authority?.active)
			throw new Error("Inconsistent site protection");
		const claim = kv.get<Claim>("claim");
		if (claim && claim.revision < revision) {
			const selected = this.#profile.authority;
			if (selected?.active) kv.delete("claim");
			else if (
				selected &&
				this.#profile.installed[selected.name].digest === claim.digest
			)
				kv.put("claim", { ...claim, revision });
		}
		const backup = kv.get<AuthorityBackup>("authorityBackup");
		if (backup) {
			if (this.#profile.installed[backup.name]?.digest !== backup.digest)
				await this.#restoreAuthority();
			else {
				try {
					await this.#finishAuthority();
				} catch (error) {
					console.error("Authority backup cleanup failed", error);
				}
			}
		}
		return profile;
	}

	async #preflight(
		profile: Profile,
		release: Composition,
		mode: "trial" | "activate" | "change" = "change",
	) {
		const clean = () =>
			this.env.CHILD.change([
				["delete", "check"],
				["delete", "check-access"],
			]);
		await clean();
		try {
			if (mode !== "trial" && !profile.authority) {
				await this.env.CHILD.change([["clone", facet(site), "check"]]);
			}
			if (profile.authority && mode !== "trial") {
				const claimed = !!this.#profile.authority?.active;
				if (claimed)
					await this.env.CHILD.change([["clone", "access", "check-access"]]);
				if ((await authority(this.env, profile, true).ready()) !== claimed)
					throw new Error("Incompatible authority state");
			}
			const probe = profile.authority
				? {
						space: "check",
						session: "",
						expires: 0,
						generation: 1,
						manage: false,
						actions: [],
					}
				: null;
			return await this.#mount(profile, release, probe, true).ready();
		} finally {
			await clean();
		}
	}

	async #drain(presets?: string[]) {
		if (this.#inFlight) {
			const idle = Promise.withResolvers<void>();
			this.#drained = idle.resolve;
			await Promise.race([idle.promise, scheduler.wait(10_000)]);
			this.#drained = undefined;
			if (this.#inFlight) return "Workbench busy";
		}
		for (const [, mark] of Array.from(
			this.ctx.storage.kv.list<HostMark>({ prefix: "harness" }),
		)) {
			if (mark.revision !== this.#profile.revision) continue;
			const host = await this.#attached({
				space: mark.space,
				revision: mark.revision,
				generation: mark.generation,
			});
			const refusal = await host.drain(presets);
			if (refusal) return refusal;
		}
		return undefined;
	}

	#backupAuthority() {
		return this.env.CHILD.change([
			["delete", "attempt-access"],
			["clone", "access", "attempt-access"],
		]);
	}

	async #restoreAuthority() {
		await this.env.CHILD.change([
			["delete", "access"],
			["clone", "attempt-access", "access"],
		]);
		await this.#finishAuthority();
	}

	async #finishAuthority() {
		this.ctx.storage.kv.delete("authorityBackup");
		await this.env.CHILD.change([["delete", "attempt-access"]]);
	}

	async #commit(next: Profile, release: Composition, origin?: string) {
		const { storage } = this.ctx;
		const keys = Array.from(
			storage.kv.list({ prefix: "harness" }),
			([key]) => key,
		);
		if (keys.length)
			await this.env.CHILD.change(keys.map((key) => ["abort", key]));
		this.#sockets.reset();
		this.#hosts.clear();
		if (origin) next.protectedOrigin = origin;
		await this.env.CATALOG.commit(
			next.revision - 1,
			serialize(next),
			!!origin,
			restricted(next),
		);
		this.#profile = next;
		this.#release = Promise.resolve(release);
		for (const key of keys) storage.kv.delete(key);
		storage.kv.delete("claim");
	}

	async #change(
		current: Profile,
		next: Profile,
		request: Request,
		success: Response,
		failed: (message: string) => Response,
		claim?: { digest: string; form: URLSearchParams },
	) {
		const { kv } = this.ctx.storage;
		const existingClaim = kv.get<Claim>("claim");
		if (
			this.#preparing ||
			current.revision !== this.#profile.revision ||
			(existingClaim && !claim) ||
			kv.get("authorityBackup")
		)
			return failed("Profile changed or busy");
		if (!reserve(kv, "management"))
			return failed("Shared profile budget exhausted");
		this.#preparing = true;
		try {
			const release = await compose(this.env.CATALOG, next);
			for (const [name, item] of Object.entries(next.installed)) {
				if (
					!item.enabled &&
					!current.pending &&
					current.installed[name]?.digest !== item.digest
				)
					await checkArtifact(this.env.CATALOG, item.digest);
			}
			const presets = await this.#preflight(next, release);
			const { promise, resolve } = Promise.withResolvers<void>();
			this.#changing = promise;
			let authorityBackup: AuthorityBackup | undefined;
			let committed = false;
			try {
				const refusal = await this.#drain(presets);
				if (refusal) return failed(refusal);
				const reviewer = current.authority?.active
					? await authority(this.env, current).authenticate(
							credentials(request),
						)
					: null;
				if (current.authority?.active && !reviewer?.manage)
					return failure(403, "Approval expired");
				if (claim) {
					const origin = new URL(request.url).origin;
					const { digest } = claim;
					if (
						existingClaim &&
						(existingClaim.origin !== origin ||
							existingClaim.revision !== current.revision ||
							existingClaim.digest !== digest)
					)
						return failure(409);
					const attempt = existingClaim?.attempt ?? crypto.randomUUID();
					kv.put("claim", {
						attempt,
						origin,
						revision: current.revision,
						digest,
					});
					await this.ctx.storage.sync();
					const input = new Request(request.url, {
						method: "POST",
						body: claim.form,
					});
					const result = await authority(this.env, current).bootstrap(
						input,
						attempt,
					);
					if (result.status !== 303) {
						if (!existingClaim && result.status === 400) kv.delete("claim");
						return result;
					}
				}
				const replaced =
					next.authority?.name !== current.authority?.name ||
					(next.authority &&
						current.installed[next.authority.name]?.digest !==
							next.installed[next.authority.name].digest);
				if (replaced && current.authority?.active && next.authority) {
					await this.#backupAuthority();
					const { name } = next.authority;
					authorityBackup = { name, digest: next.installed[name].digest };
					kv.put("authorityBackup", authorityBackup);
					await this.ctx.storage.sync();
				}
				if (replaced) await this.env.CHILD.change([["abort", "access"]]);
				if (next.authority?.active) {
					const selected = authority(this.env, next);
					if (!(await selected.ready())) throw new Error("Authority not ready");
					if (replaced && reviewer) {
						const verified = await selected.authenticate(credentials(request));
						if (
							!verified?.manage ||
							verified.space !== reviewer.space ||
							verified.session !== reviewer.session ||
							verified.generation !== reviewer.generation ||
							!(await selected.valid(verified.space, verified.generation))
						)
							throw new Error("Authority cannot resume the approving session");
					}
				}
				await this.#commit(
					next,
					release,
					claim ? new URL(request.url).origin : undefined,
				);
				committed = true;
				if (authorityBackup) {
					try {
						await this.#finishAuthority();
					} catch (error) {
						console.error("Authority backup cleanup failed", error);
					}
				}
				return success;
			} catch (error) {
				if (!committed) {
					if (authorityBackup) await this.#restoreAuthority();
					else await this.env.CHILD.change([["abort", "access"]]);
				}
				throw error;
			} finally {
				this.#changing = undefined;
				resolve();
			}
		} catch (error) {
			if (error instanceof ClientDependencyError) return failed(error.message);
			console.error("Profile change failed", error);
			return failed("Could not activate the selected artifacts");
		} finally {
			this.#preparing = false;
		}
	}

	async #access(request: Request, profile: Profile, { origin, pathname }: URL) {
		if (!profile.authority) return failure(404);
		const { name, active } = profile.authority;
		const pin = profile.installed[name];
		const provider = authority(this.env, profile);
		const { revision } = profile;
		const decision =
			pathname === "/access/continue" || pathname === "/access/skip";
		if (
			request.method === "POST" &&
			(decision ||
				pathname === "/access/claim" ||
				pathname === "/access/replace")
		) {
			if (request.headers.get("origin") !== origin) return failure(403);
			if (
				request.headers.get("content-type")?.split(";", 1)[0] !==
					"application/x-www-form-urlencoded" ||
				!request.body
			)
				return failure(400);
			const { value } = await request.body
				.getReader({ mode: "byob" })
				.readAtLeast(8193, new Uint8Array(8193));
			if (!value || value.length > 8192) return failure(400);
			const form = new URLSearchParams(new TextDecoder().decode(value));
			const target = form.get("digest");
			if (
				form.size !== new Set(form.keys()).size ||
				!target ||
				form.get("revision") !== String(revision)
			)
				return failure(409, "Reload the current selection");
			const failed = (message: string) => failure(409, message);
			if (pathname === "/access/claim") {
				if (active || target !== pin.digest) return failure(409);
				const proof = form.get("proof");
				if (
					!proof ||
					!(await this.env.CATALOG.confirm(proof, origin, revision, target))
				)
					return failure(403, "Confirmation unavailable");
				form.delete("proof");
				const next = {
					revision: revision + 1,
					installed: { [name]: pin },
					authority: { name, active: true },
					pending: profile.pending,
					brand: profile.brand,
				};
				return this.#change(profile, next, request, redirect(), failed, {
					digest: target,
					form,
				});
			}
			if (
				!active ||
				!(await provider.authenticate(credentials(request)))?.manage
			)
				return failure(403);
			if (decision) {
				const { pending, ...next } = profile;
				if (!pending || target !== pin.digest || form.size !== 2)
					return failure(409);
				next.revision++;
				const approved =
					pathname === "/access/continue"
						? await prepareProfile(this.env.CATALOG, next, pending)
						: next;
				return this.#change(profile, approved, request, redirect(), failed);
			}
			if (
				profile.pending ||
				target === pin.digest ||
				!(await this.env.CATALOG.list()).includes(target)
			)
				return failure(409);
			const next = {
				...profile,
				revision: revision + 1,
				installed: {
					...profile.installed,
					[name]: { digest: target, enabled: true, generation: revision + 1 },
				},
			};
			return this.#change(profile, next, request, redirect(), failed);
		}
		this.#inFlight++;
		try {
			const unavailable = new Map<string, string>();
			const review =
				pathname === "/access" && active && request.method === "GET";
			const entries =
				pathname === "/access/grant"
					? await catalog(this.env.CATALOG)
					: review && !profile.pending
						? await catalog(this.env.CATALOG, unavailable).catch(() => [])
						: [];
			const { scopes } = permissions(profile, entries);
			const upgrades = entries
				.filter(
					(item) =>
						item.name === name && item.digest !== pin.digest && item.authority,
				)
				.map(({ digest, version }) => ({ digest, version }));
			const { response, revoked, session } = await provider.handle(request, {
				active,
				revision,
				digest: pin.digest,
				pending:
					review &&
					profile.pending &&
					(await provider.authenticate(credentials(request)))?.manage
						? profile.pending
						: undefined,
				actions: Object.keys(scopes),
				scopes,
				upgrades,
				unavailable: Array.from(unavailable)
					.filter(([spec]) => spec.startsWith(`${name}@`))
					.map(([spec, reason]) => ({
						version: spec.slice(name.length + 1),
						reason,
					})),
			});
			if (revoked) await this.#revoke(revoked);
			else if (session) this.#sockets.resetSession(session);
			return response;
		} finally {
			this.#finished();
		}
	}

	async #manage(
		request: Request,
		profile: Profile,
		action: string,
		grant: Grant | null,
	) {
		const writable = canManage(grant, profile.pending);
		if (!writable && !readActions.includes(action))
			return failure(403, "Not allowed");
		this.#inFlight++;
		let tracked = true;
		try {
			const unavailable = new Map<string, string>();
			const entries = await catalog(this.env.CATALOG, unavailable);
			const { response, next, failed } = await plan(
				request,
				entries,
				profile,
				writable,
				unavailable,
			);
			if (!next) return response;
			this.#finished();
			tracked = false;
			return this.#change(profile, next, request, response, failed);
		} finally {
			if (tracked) this.#finished();
		}
	}

	async open(id: string, request: Request) {
		if (new URL(request.url).pathname !== mux) return failure(404);
		return this.#request(request, id);
	}

	override async fetch(request: Request) {
		const response = await this.#request(request);
		return response instanceof Response ? response : failure(400);
	}

	async #request(
		request: Request,
		id?: string,
	): Promise<Response | { key: string; data: Connection }> {
		try {
			await this.#starting;
			if (this.#changing) await this.#changing;
			const url = new URL(request.url);
			const { pathname } = url;
			const { kv } = this.ctx.storage;
			const claim = kv.get<Claim>("claim");
			const profile = this.#profile;
			const origin = profile.protectedOrigin ?? claim?.origin;
			if (origin && origin !== url.origin) return failure(403);
			if (claim || restricted(profile)) {
				if (request.method === "GET" && pathname === "/") return redirect();
				if (
					!(request.method === "GET" && pathname === "/access") &&
					!(request.method === "POST" && pathname === "/access/claim")
				)
					return failure(403);
			}
			const read = request.method === "GET" || request.method === "HEAD";
			if (!read && request.method !== "POST") return failure(405);
			if (
				read &&
				!(request.method === "GET" && ["/", mux, "/access"].includes(pathname))
			) {
				if (pathname.startsWith("/plugins/"))
					return asset(
						this.env.CATALOG,
						url,
						profile,
						request.method === "HEAD",
					);
				if (!extensionPath.test(pathname)) return failure(404);
			}
			if (pathname === "/access" || pathname.startsWith("/access/"))
				return await this.#access(request, profile, url);
			const active = profile.authority?.active;
			const grant = active
				? await authority(this.env, profile).authenticate(credentials(request))
				: null;
			if (active && !grant)
				return pathname === "/" && request.method === "GET"
					? redirect()
					: failure(401, "Sign in required");
			if (
				grant &&
				(pathname === mux
					? url.searchParams.get("session")
					: request.method === "POST"
						? request.headers.get("x-mtm-session")
						: grant.session) !== grant.session
			)
				return failure(403, "Reload the current session");
			if (this.#changing || profile.revision !== this.#profile.revision)
				return failure(409);
			const action = pathname.startsWith("/api/")
				? pathname.slice(5)
				: undefined;
			if (
				request.method === "POST" &&
				action &&
				managementActions.includes(action)
			)
				return await this.#manage(request, profile, action, grant);
			if (pathname === "/api/session/create" && !reserve(kv, "sessions"))
				return failure(429, "Session rate limit exceeded");
			const denied = reserveConfiguration(kv, pathname, grant?.space);
			if (denied) return denied;
			if (
				(pathname === binaryUploadPath ||
					pathname === "/api/fileUploads/upload") &&
				!reserve(kv, "uploads")
			)
				return failure(429, "Upload budget exhausted");
			this.#inFlight++;
			try {
				const release = await this.#composition(profile);
				const operation = read
					? undefined
					: (action ?? release.routes.get(pathname));
				if (request.method === "POST" && !operation) return failure(404);
				if (
					operation &&
					grant &&
					!grant.manage &&
					Object.hasOwn(release.scopes, operation) &&
					!grant.actions.includes(release.scopes[operation])
				)
					return failure(403, "Not allowed");
				const scope = {
					space: grant?.space ?? site,
					generation: grant?.generation ?? 0,
					revision: profile.revision,
					session: grant?.session,
				};
				if (grant && !(await this.valid(scope))) return failure(403);
				const host = await this.#live(profile, release, grant);
				if (grant && !(await this.valid(scope))) return failure(403);
				if (pathname === mux)
					return id
						? await this.#sockets.upgrade(id, request, host, scope, grant)
						: failure(426);
				if (read && pathname !== "/")
					return await host.fetch(
						new Request(url, { method: request.method, redirect: "manual" }),
					);
				const browser = browserId(request);
				if (request.method === "GET") {
					const response = page(
						release.graph,
						await host.access(),
						grant?.session,
					);
					if (!browser)
						response.headers.set(
							"set-cookie",
							`__Host-mtm=${crypto.randomUUID()}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`,
						);
					return response;
				}
				const headers = new Headers(request.headers);
				headers.delete("cookie");
				headers.delete("authorization");
				headers.delete("x-mtm-session");
				headers.set("x-mtm-browser", browser ?? "");
				const window = headers.get("x-mtm-window");
				if (grant && window)
					headers.set("x-mtm-window", `${grant.session}:${window}`);
				return await host.fetch(new Request(request, { headers }));
			} finally {
				this.#finished();
			}
		} catch (error) {
			console.error("Workbench request failed", error);
			return failure(503);
		}
	}

	async dispatch(id: string, message: string) {
		if (this.#changing) return false;
		this.#inFlight++;
		try {
			return await this.#sockets.dispatch(id, message);
		} finally {
			this.#finished();
		}
	}

	async close(id: string) {
		if (this.#changing) await this.#changing;
		await this.#sockets.close(id);
	}
}
