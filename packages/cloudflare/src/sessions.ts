import type { Context } from "@deepseek-ai/cordis";
import * as session from "@deepseek-ai/dsh-session";
import SessionPersistence, * as db from "@deepseek-ai/dsh-session-persistence";
import type {} from "./platform.ts";

const sessions = `SELECT id, header, inherited,
  (SELECT coalesce(max(seq) + 1, 0) FROM session_events WHERE session_id = sessions.id) AS eventCount
  FROM sessions`;

type Row = {
	id: session.SessionId;
	header: string;
	inherited: number;
	eventCount: number;
};
type Writer = db.SessionHandle & {
	error?: Error;
	closing?: Promise<void>;
	receive(event: session.SessionEvent): void;
};

function snapshot({ id, header, eventCount }: Row) {
	const meta: session.SessionHeader = Object.freeze(JSON.parse(header));
	db.assertStoredId(id, meta);
	db.assertVersion(meta);
	return {
		header: meta,
		eventCount,
		revision: db.SessionPersistenceRevision(`${id}:${eventCount}`),
	};
}

export default class Sessions extends SessionPersistence {
	static inject = ["durableObject"];
	private readonly storage;
	private readonly writers = new Map<session.SessionId, Writer>();

	constructor(ctx: Context) {
		super(ctx);
		this.storage = ctx.durableObject.storage;
		this.storage.sql.exec(`CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, header TEXT NOT NULL, inherited INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS session_events (
        session_id TEXT NOT NULL, seq INTEGER NOT NULL, event TEXT NOT NULL, PRIMARY KEY (session_id, seq))`);
		ctx.on("session/event", ({ id }, event) =>
			this.writers.get(id)?.receive(event),
		);
		ctx.on("session/flush", ({ id }) => {
			const writer = this.writers.get(id);
			return writer?.closing ?? writer?.flush();
		});
		ctx.on("session/disposed", ({ id }) => this.writers.get(id)?.close());
		ctx.effect(
			() => () =>
				Promise.all(
					Array.from(this.writers.values(), (writer) => writer.close()),
				),
		);
	}

	private find(id: session.SessionId, signal?: AbortSignal) {
		signal?.throwIfAborted();
		return this.storage.sql
			.exec<Row>(`${sessions} WHERE id = ?`, id)
			.toArray()
			.at(0);
	}

	private insert(
		id: session.SessionId,
		events: readonly session.SessionEvent[],
	) {
		for (const event of events)
			this.storage.sql.exec(
				"INSERT INTO session_events VALUES (?, ?, ?)",
				id,
				event.seq,
				JSON.stringify(event),
			);
	}

	create: SessionPersistence["create"] = async (
		header,
		{ signal, parentSource, inheritedEventCount } = {},
	) => {
		signal?.throwIfAborted();
		const log = session.checkSessionLog(
			header.id,
			header,
			parentSource?.events,
			inheritedEventCount,
			"snapshot",
		);
		const { id } = log.header;
		const { sql } = this.storage;
		this.storage.transactionSync(() => {
			if (this.find(id)) throw new db.SessionAlreadyExistsError(id);
			sql.exec(
				"INSERT INTO sessions VALUES (?, ?, ?)",
				id,
				JSON.stringify(log.header),
				log.inheritedEventCount,
			);
			this.insert(id, log.events);
		});
		const writer = this.handle(
			log.header,
			"write",
			log.inheritedEventCount,
			log.events.length,
		);
		if (parentSource) {
			try {
				await writer.flush();
			} catch (error) {
				if (!writer.closing) this.writers.delete(id);
				throw error;
			}
		}
		return writer;
	};

	open: SessionPersistence["open"] = async (id, access, { signal } = {}) => {
		const row = this.find(id, signal);
		if (!row) throw new db.SessionPersistenceNotFoundError(id);
		return this.handle(
			snapshot(row).header,
			access,
			row.inherited,
			row.eventCount,
		);
	};

	stat: SessionPersistence["stat"] = async (id, { signal } = {}) => {
		const row = this.find(id, signal);
		return row && snapshot(row);
	};

	list: SessionPersistence["list"] = async ({ signal } = {}) => {
		signal?.throwIfAborted();
		return Array.from(this.storage.sql.exec<Row>(sessions), snapshot);
	};

	async flush() {
		const errors: unknown[] = [];
		const barriers = [];
		for (const writer of this.writers.values()) {
			if (writer.closing) barriers.push(writer.closing);
			else if (writer.error) errors.push(writer.error);
		}
		if (barriers.length < this.writers.size) barriers.push(this.storage.sync());
		for (const result of await Promise.allSettled(barriers))
			if (result.status === "rejected") errors.push(result.reason);
		if (errors.length)
			throw new AggregateError(errors, "Session persistence failed");
	}

	private handle(
		header: session.SessionHeader,
		access: db.SessionAccess,
		inherited: number,
		cursor: number,
	) {
		const { id } = header;
		const { storage, writers } = this;
		if (access === "write" && writers.has(id))
			throw new db.SessionAlreadyOwnedError(id);
		const check = (
			operation: "append" | "flush" | "read",
			signal?: AbortSignal,
		) => {
			if (handle.closing) throw new db.SessionHandleClosedError(id, operation);
			if (access !== "write" && operation !== "read")
				throw new db.SessionReadOnlyError(id, operation);
			signal?.throwIfAborted();
			if (handle.error) throw handle.error;
		};
		const append = (events: readonly session.SessionEvent[]) => {
			db.assertContiguous(id, events, cursor);
			storage.transactionSync(() => this.insert(id, events));
			cursor += events.length;
		};
		const close = () =>
			(handle.closing ??=
				access === "write"
					? handle.flush().finally(() => writers.delete(id))
					: Promise.resolve());
		const handle: Writer = {
			id,
			header,
			access,
			inheritedEventCount: session.SessionLogOffset(inherited),
			async read(
				offset = 0,
				length = Number.MAX_SAFE_INTEGER,
				{ signal } = {},
			) {
				check("read", signal);
				const rows = storage.sql.exec<{ event: string }>(
					"SELECT event FROM session_events WHERE session_id = ? AND seq >= ? ORDER BY seq LIMIT ?",
					id,
					session.SessionLogOffset(offset),
					session.SessionLogOffset(length),
				);
				const events: session.SessionEvent[] = Array.from(rows, ({ event }) =>
					JSON.parse(event),
				);
				db.assertContiguous(id, events, offset);
				return {
					eventState: "detached",
					events: db.validateStoredEvents(header, events),
				};
			},
			receive(event) {
				check("append");
				try {
					append([event]);
				} catch (cause) {
					handle.error = new Error(`Failed to persist session ${id}`, {
						cause,
					});
					throw handle.error;
				}
			},
			async append(events, { signal } = {}) {
				check("append", signal);
				append(db.materializeAppendBatch(events));
			},
			async flush({ signal } = {}) {
				check("flush", signal);
				await storage.sync();
			},
			close,
			[Symbol.asyncDispose]: close,
		};
		if (access === "write") writers.set(id, handle);
		return handle;
	}
}
