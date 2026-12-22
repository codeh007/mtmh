import type { Context } from "@deepseek-ai/cordis";
import {
	checkSessionLog,
	type SessionEvent,
	type SessionHeader,
	type SessionId,
	SessionLogOffset,
} from "@deepseek-ai/dsh-session";
import SessionPersistence, {
	assertContiguous,
	assertStoredId,
	assertVersion,
	materializeAppendBatch,
	type SessionAccess,
	SessionAlreadyExistsError,
	SessionAlreadyOwnedError,
	type SessionHandle,
	SessionHandleClosedError,
	type SessionPersistenceCreateOptions,
	type SessionPersistenceListOptions,
	SessionPersistenceNotFoundError,
	type SessionPersistenceOpenOptions,
	SessionPersistenceRevision,
	type SessionPersistenceSnapshot,
	type SessionPersistenceStatOptions,
	SessionReadOnlyError,
	validateStoredEvents,
} from "@deepseek-ai/dsh-session-persistence";
import {
	type KvUnit,
	type KvUnitDescriptor,
	type StorageBackend,
	StorageError,
	storageBackendServiceKey,
	UNIT_NAME_RE,
} from "@deepseek-ai/dsh-storage";

const backend = "durable-object";
const sessions = `SELECT id, header, inherited,
  (SELECT coalesce(max(seq) + 1, 0) FROM session_events WHERE session_id = sessions.id) AS eventCount
  FROM sessions`;

type SessionRow = {
	id: SessionId;
	header: string;
	inherited: number;
	eventCount: number;
};
type SessionWriter = Pick<SessionHandle, "flush" | "close"> & {
	error?: Error;
	receive(event: SessionEvent): void;
};

function snapshot({
	id,
	header,
	eventCount,
}: SessionRow): SessionPersistenceSnapshot {
	const meta: SessionHeader = Object.freeze(JSON.parse(header));
	assertStoredId(id, meta);
	assertVersion(meta);
	return {
		header: meta,
		eventCount,
		revision: SessionPersistenceRevision(`${id}:${eventCount}`),
	};
}

function sessionPlugin(storage: DurableObjectStorage) {
	const { sql } = storage;
	const writers = new Map<SessionId, SessionWriter>();
	const find = (id: SessionId) =>
		sql.exec<SessionRow>(`${sessions} WHERE id = ?`, id).toArray().at(0);
	const insert = (id: SessionId, events: readonly SessionEvent[]) => {
		for (const event of events)
			sql.exec(
				"INSERT INTO session_events VALUES (?, ?, ?)",
				id,
				event.seq,
				JSON.stringify(event),
			);
	};

	return class SqlSessions extends SessionPersistence {
		constructor(ctx: Context) {
			super(ctx);
			sql.exec(
				"CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, header TEXT NOT NULL, inherited INTEGER NOT NULL)",
			);
			sql.exec(`CREATE TABLE IF NOT EXISTS session_events (
        session_id TEXT NOT NULL, seq INTEGER NOT NULL, event TEXT NOT NULL, PRIMARY KEY (session_id, seq))`);
			ctx.on("session/event", (session, event) =>
				writers.get(session.id)?.receive(event),
			);
			ctx.on("session/flush", (session) => writers.get(session.id)?.flush());
			ctx.on("session/disposed", (session) => writers.get(session.id)?.close());
			ctx.effect(
				() => () =>
					Promise.all([...writers.values()].map((writer) => writer.close())),
			);
		}

		async create(
			header: SessionHeader,
			{
				signal,
				parentSource,
				inheritedEventCount,
			}: SessionPersistenceCreateOptions = {},
		) {
			signal?.throwIfAborted();
			const log = checkSessionLog(
				header.id,
				header,
				parentSource?.events,
				inheritedEventCount,
				"snapshot",
			);
			const { id } = log.header;
			storage.transactionSync(() => {
				if (find(id)) throw new SessionAlreadyExistsError(id);
				sql.exec(
					"INSERT INTO sessions VALUES (?, ?, ?)",
					id,
					JSON.stringify(log.header),
					log.inheritedEventCount,
				);
				insert(id, log.events);
			});
			return handle(
				log.header,
				"write",
				log.inheritedEventCount,
				log.events.length,
			);
		}

		async open(
			id: SessionId,
			access: SessionAccess,
			{ signal }: SessionPersistenceOpenOptions = {},
		) {
			signal?.throwIfAborted();
			const row = find(id);
			if (!row) throw new SessionPersistenceNotFoundError(id);
			return handle(
				snapshot(row).header,
				access,
				SessionLogOffset(row.inherited),
				row.eventCount,
			);
		}

		async stat(id: SessionId, { signal }: SessionPersistenceStatOptions = {}) {
			signal?.throwIfAborted();
			const row = find(id);
			return row && snapshot(row);
		}

		async list({ signal }: SessionPersistenceListOptions = {}) {
			signal?.throwIfAborted();
			return sql.exec<SessionRow>(sessions).toArray().map(snapshot);
		}

		async flush() {
			const errors = [...writers.values()].flatMap((writer) =>
				writer.error ? [writer.error] : [],
			);
			await storage.sync();
			if (errors.length)
				throw new AggregateError(errors, "Session persistence failed");
		}
	};

	function handle(
		header: SessionHeader,
		access: SessionAccess,
		inheritedEventCount: SessionLogOffset,
		cursor: number,
	): SessionHandle {
		const { id } = header;
		let closing: Promise<void> | undefined;
		const check = (
			operation: "append" | "flush" | "read",
			signal?: AbortSignal,
		) => {
			if (closing) throw new SessionHandleClosedError(id, operation);
			if (access !== "write" && operation !== "read")
				throw new SessionReadOnlyError(id, operation);
			signal?.throwIfAborted();
			if (writer.error) throw writer.error;
		};
		const append = (batch: readonly SessionEvent[]) => {
			assertContiguous(id, batch, cursor);
			storage.transactionSync(() => insert(id, batch));
			cursor += batch.length;
		};
		const flush: SessionHandle["flush"] = async ({ signal } = {}) => {
			check("flush", signal);
			await storage.sync();
		};
		const close = () => {
			if (!closing) {
				if (access === "write") writers.delete(id);
				closing = access === "write" ? flush() : Promise.resolve();
			}
			return closing;
		};
		const writer: SessionWriter = {
			flush,
			close,
			receive(event) {
				try {
					append([event]);
				} catch (cause) {
					this.error ??= new Error(`Failed to persist session ${id}`, {
						cause,
					});
					throw this.error;
				}
			},
		};
		if (access === "write") {
			if (writers.has(id)) throw new SessionAlreadyOwnedError(id);
			writers.set(id, writer);
		}
		return {
			id,
			header,
			access,
			inheritedEventCount,
			async read(
				offset = 0,
				length = Number.MAX_SAFE_INTEGER,
				{ signal } = {},
			) {
				check("read", signal);
				const rows = sql.exec<{ event: string }>(
					"SELECT event FROM session_events WHERE session_id = ? AND seq >= ? ORDER BY seq LIMIT ?",
					id,
					SessionLogOffset(offset),
					SessionLogOffset(length),
				);
				const events: SessionEvent[] = Array.from(rows, ({ event }) =>
					JSON.parse(event),
				);
				assertContiguous(id, events, offset);
				return {
					eventState: "detached",
					events: validateStoredEvents(header, events),
				};
			},
			async append(events, { signal } = {}) {
				check("append", signal);
				append(materializeAppendBatch(events));
			},
			flush,
			close,
			[Symbol.asyncDispose]: close,
		};
	}
}

function storagePlugin(storage: DurableObjectStorage) {
	const { kv } = storage;
	return class DomainStorage implements StorageBackend {
		static inject = ["storage"];
		#units: Map<string, KvUnit> | undefined = new Map();
		kv = { open: this.#open.bind(this) };

		constructor(ctx: Context) {
			ctx.effect(() => {
				const unregister = ctx.storage.backend.register(backend, this);
				return () => {
					unregister();
					return this.close();
				};
			});
			ctx.provide(storageBackendServiceKey(backend), this);
		}

		async close() {
			this.#units = undefined;
			await storage.sync();
		}

		async #open({
			name,
			version,
			compatibleVersions = [],
			tables,
			hasGlobal,
		}: KvUnitDescriptor) {
			if (!this.#units)
				throw new StorageError("closed", "Domain storage is closed");
			if (this.#units.has(name)) throw new Error(`Domain ${name} already open`);
			for (const id of [name, ...tables])
				if (!UNIT_NAME_RE.test(id))
					throw new StorageError(
						"malformed-medium",
						`Invalid storage name ${id}`,
					);
			const root = `dsh:domain:${name}:`;
			const stamp = `${root}version`;
			const global = `${root}global`;
			const saved = kv.get<number>(stamp);
			if (saved === undefined) kv.put(stamp, version);
			else if (saved !== version && !compatibleVersions.includes(saved))
				throw new StorageError(
					"version-mismatch",
					`Domain ${name} version ${saved} is incompatible with ${version}`,
				);
			const check = () => {
				if (this.#units?.get(name) !== unit)
					throw new StorageError("closed", `Domain ${name} is closed`);
			};
			const prefix = (table: string) => {
				if (!tables.includes(table))
					throw new Error(`Unknown table ${name}.${table}`);
				return `${root}table:${table}:`;
			};
			const write = async (mutate: () => boolean) => {
				check();
				storage.transactionSync(() => {
					if (mutate() && kv.get(stamp) !== version) kv.put(stamp, version);
				});
				await storage.sync();
			};
			const remove: KvUnit["deleteRecords"] = (table, keys) =>
				write(() => {
					const start = prefix(table);
					let changed = false;
					for (const key of keys) if (kv.delete(start + key)) changed = true;
					return changed;
				});
			const unit: KvUnit = {
				async loadAll() {
					check();
					const records: Record<string, Record<string, unknown>> = {};
					for (const table of tables) {
						const start = prefix(table);
						records[table] = Object.fromEntries(
							Array.from(kv.list({ prefix: start }), ([key, value]) => [
								key.slice(start.length),
								value,
							]),
						);
					}
					return {
						tables: records,
						global: hasGlobal ? (kv.get(global) ?? null) : null,
					};
				},
				putRecord: (table, key, value) =>
					write(() => {
						kv.put(prefix(table) + key, value);
						return true;
					}),
				deleteRecord: (table, key) => remove(table, [key]),
				deleteRecords: remove,
				setGlobal: (value) =>
					write(() => {
						if (!hasGlobal)
							throw new Error(`Domain ${name} has no global slot`);
						kv.put(global, value);
						return true;
					}),
				close: async () => {
					if (this.#units?.get(name) !== unit) return;
					this.#units.delete(name);
					await storage.sync();
				},
			};
			this.#units.set(name, unit);
			return unit;
		}
	};
}

export function persistence(storage: DurableObjectStorage) {
	return {
		"storage-sql": storagePlugin(storage),
		"session-persistence-sql": sessionPlugin(storage),
	};
}
