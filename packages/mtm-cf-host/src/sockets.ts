import type { Grant, Scope } from "./access.ts";
import type { Environment } from "./child.ts";
import type { SocketRpc } from "./harness.ts";
import { windowId } from "./mux.ts";

export type Connection = Scope & { id: string; expires?: number };

export class Sockets {
	readonly #connections = new Map<string, Connection>();
	readonly #restoring = new Map<string, Connection>();
	readonly #relay: Environment["SOCKETS"];
	readonly #host: (scope: Scope) => Promise<SocketRpc>;
	readonly #valid: (scope: Scope) => Promise<boolean>;
	readonly #waitUntil: (task: Promise<void>) => void;

	constructor(
		relay: Environment["SOCKETS"],
		host: (scope: Scope) => Promise<SocketRpc>,
		valid: (scope: Scope) => Promise<boolean>,
		waitUntil: (task: Promise<void>) => void,
	) {
		this.#relay = relay;
		this.#host = host;
		this.#valid = valid;
		this.#waitUntil = waitUntil;
	}

	async restore(
		connections: { id: string; data: Connection }[],
	): Promise<string[]> {
		this.#connections.clear();
		this.#restoring.clear();
		for (const { id, data } of connections) {
			if (data && data.id === id && (await this.#authorized(data))) {
				this.#connections.set(id, data);
				this.#restoring.set(data.space, data);
			}
		}
		for (const [space, scope] of this.#restoring) {
			const host = await this.#host(scope);
			if (this.#restoring.has(space)) await this.resume(space, host);
		}
		return [...this.#connections.keys()];
	}

	async resume(space: string, host: SocketRpc): Promise<void> {
		const restoring = this.#restoring.delete(space);
		const ids = this.#ids((c) => c.space === space);
		const live = new Set(await host.resume(ids));
		const lost = ids.filter((id) => !live.has(id));
		if (restoring) {
			for (const id of lost) this.#connections.delete(id);
		} else this.#reset(lost);
	}

	async upgrade(
		id: string,
		request: Request,
		host: SocketRpc,
		scope: Scope,
		grant: Grant | null,
	): Promise<{ key: string; data: Connection } | Response> {
		const window = windowId(request);
		if (!window) return new Response(null, { status: 400 });
		const key = grant ? `${grant.session}:${window}` : window;
		const data = { ...scope, id, expires: grant?.expires };
		this.#connections.set(id, data);
		try {
			await host.open(id, key);
		} catch (error) {
			this.#connections.delete(id);
			throw error;
		}
		if (!this.#connections.has(id)) {
			await host.close(id);
			return new Response(null, { status: 403 });
		}
		return { key, data };
	}

	async #authorized(connection: Connection): Promise<boolean> {
		return (
			(connection.expires === undefined || connection.expires > Date.now()) &&
			this.#valid(connection)
		);
	}

	async #current(id: string) {
		const connection = this.#connections.get(id);
		if (!connection) return;
		const valid = await this.#authorized(connection);
		if (this.#connections.get(id) !== connection) return;
		if (valid) return connection;
		this.#reset([id], true);
		return undefined;
	}

	async dispatch(id: string, text: string): Promise<boolean> {
		const connection = await this.#current(id);
		if (!connection) return false;
		const host = await this.#host(connection);
		if ((await this.#current(id)) !== connection) return true;
		return host.dispatch(id, text);
	}

	async close(id: string): Promise<void> {
		const connection = this.#connections.get(id);
		if (!connection) return;
		this.#connections.delete(id);
		try {
			await (await this.#host(connection)).close(id);
		} catch {}
	}

	async send(scope: Scope, id: string, text: string): Promise<void> {
		const connection = await this.#current(id);
		if (
			!connection ||
			scope.space !== connection.space ||
			scope.generation !== connection.generation ||
			scope.revision !== connection.revision
		)
			throw new Error("Socket closed");
		await this.#relay.send(id, text);
	}

	#ids(matches: (connection: Connection) => boolean): string[] {
		return [...this.#connections.values()].filter(matches).map((c) => c.id);
	}

	#reset(ids: string[], closePeers = false): void {
		if (!ids.length) return;
		for (const id of ids) {
			if (closePeers) this.#waitUntil(this.close(id));
			else this.#connections.delete(id);
		}
		this.#waitUntil(this.#relay.resetIds(ids, closePeers ? 1001 : 1012));
	}

	reset(space?: string): void {
		this.#reset(this.#ids((c) => space === undefined || c.space === space));
	}

	resetSession(session: string): void {
		const ids = this.#ids((c) => c.session === session);
		this.#reset(ids, true);
	}
}
