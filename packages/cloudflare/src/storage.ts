import type { Context } from "@deepseek-ai/cordis";
import * as dsh from "@deepseek-ai/dsh-storage";
import type {} from "./platform.ts";

const backend = "durable-object";

export default class DomainStorage implements dsh.StorageBackend {
	static inject = ["storage", "durableObject"];
	private readonly storage;
	private units: Map<string, dsh.KvUnit> | undefined = new Map();
	readonly kv = { open: this.open.bind(this) };

	constructor(ctx: Context) {
		this.storage = ctx.durableObject.storage;
		ctx.effect(() => ctx.storage.backend.register(backend, this));
		ctx.effect(() => () => this.close());
		ctx.provide(dsh.storageBackendServiceKey(backend), this);
	}

	async close() {
		this.units = undefined;
		await this.storage.sync();
	}

	private async open({
		name,
		version,
		compatibleVersions = [],
		tables,
		hasGlobal,
	}: dsh.KvUnitDescriptor) {
		if (!this.units)
			throw new dsh.StorageError("closed", "Domain storage is closed");
		if (this.units.has(name)) throw new Error(`Domain ${name} already open`);
		for (const id of [name, ...tables])
			if (!dsh.UNIT_NAME_RE.test(id))
				throw new dsh.StorageError(
					"malformed-medium",
					`Invalid storage name ${id}`,
				);

		const { kv } = this.storage;
		const root = `dsh:domain:${name}:`;
		const stamp = `${root}version`;
		const global = `${root}global`;
		const saved = kv.get<number>(stamp);
		if (saved === undefined) kv.put(stamp, version);
		else if (saved !== version && !compatibleVersions.includes(saved))
			throw new dsh.StorageError(
				"version-mismatch",
				`Domain ${name} version ${saved} is incompatible with ${version}`,
			);

		const check = () => {
			if (this.units?.get(name) !== unit)
				throw new dsh.StorageError("closed", `Domain ${name} is closed`);
		};
		const prefix = (table: string) => {
			if (!tables.includes(table))
				throw new Error(`Unknown table ${name}.${table}`);
			return `${root}table:${table}:`;
		};
		const write = async (mutate: () => boolean) => {
			check();
			this.storage.transactionSync(() => {
				if (mutate() && kv.get(stamp) !== version) kv.put(stamp, version);
			});
			await this.storage.sync();
		};
		const unit: dsh.KvUnit = {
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
			deleteRecord: (table, key) => unit.deleteRecords(table, [key]),
			deleteRecords: (table, keys) =>
				write(() => {
					const start = prefix(table);
					let changed = false;
					for (const key of keys) if (kv.delete(start + key)) changed = true;
					return changed;
				}),
			setGlobal: (value) =>
				write(() => {
					if (!hasGlobal) throw new Error(`Domain ${name} has no global slot`);
					kv.put(global, value);
					return true;
				}),
			close: async () => {
				if (this.units?.get(name) !== unit) return;
				this.units.delete(name);
				await this.storage.sync();
			},
		};
		this.units.set(name, unit);
		return unit;
	}
}
