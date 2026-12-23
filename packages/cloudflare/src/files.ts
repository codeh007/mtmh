import { Buffer } from "node:buffer";
import { EventEmitter } from "node:events";
import { basename, dirname, resolve } from "node:path/posix";
import { pathToFileURL } from "node:url";
import type { Context } from "@deepseek-ai/cordis";
import * as dsh from "@deepseek-ai/dsh-fs";
import { attachmentRoot, workspaceRoot } from "./paths.ts";
import type {} from "./platform.ts";

const { FsError, FsVersion } = dsh;
const maxTextBytes = 1024 * 1024;
const within = (root: string, path: string) =>
	path === root || path.startsWith(`${root}/`);
const targetAt = (path: string): dsh.FsTarget => ({
	displayPath: path,
	targetKey: dsh.FsTargetKey(path),
});
const normalize = (text: string) => text.replaceAll("\r\n", "\n");
const info = "SELECT path, version, length(body) AS size FROM files";
type Row = { path: string; version: dsh.FsVersion; size: number | null };
type WriteArgs = Parameters<dsh.FileSystem["writeText"]>;
type EditArgs = Parameters<dsh.FileSystem["editText"]>;
type ByteRange = Parameters<dsh.FileSystem["readByteRange"]>[1];

function canonical(path: string, cwd = workspaceRoot) {
	const absolute = resolve(workspaceRoot, cwd, path);
	if (
		!within(workspaceRoot, absolute) ||
		!absolute.isWellFormed() ||
		/[\0\\]/u.test(absolute) ||
		absolute.length > 4096 ||
		absolute.split("/").length > 34
	)
		throw new FsError("Invalid workspace path", "FS_PERMISSION_DENIED");
	return absolute;
}

function metadata({ size, version }: Row): dsh.FsInfo {
	return size === null
		? { type: "directory", version }
		: { type: "file", size, version };
}

function edit(
	raw: string | undefined,
	{ oldString, newString, replaceAll }: dsh.FsEditRequest,
) {
	if (raw === undefined) throw new FsError("File not found", "FS_NOT_FOUND");
	const before = normalize(raw);
	const needle = normalize(oldString);
	const replacement = normalize(newString);
	if (!needle || !before.includes(needle))
		throw new FsError("Text not found", "FS_EDIT_NOT_FOUND");
	const parts = before.split(needle);
	if (parts.length > 2 && !replaceAll)
		throw new FsError("Multiple matches", "FS_AMBIGUOUS_EDIT");
	if (
		before.length + (replacement.length - needle.length) * (parts.length - 1) >
		maxTextBytes
	)
		throw new FsError("Edited file exceeds 1 MiB", "FS_TOO_LARGE");
	const after = parts.join(replacement);
	return raw.includes("\r\n") ? after.replaceAll("\n", "\r\n") : after;
}

async function* decodeText(chunks: AsyncIterable<Uint8Array>) {
	const decoder = new TextDecoder("utf-8", { fatal: true });
	const decode = (bytes?: Uint8Array) => {
		try {
			return decoder.decode(bytes, { stream: bytes !== undefined });
		} catch (cause) {
			throw new FsError("Invalid UTF-8", "FS_NOT_TEXT", { cause });
		}
	};
	for await (const bytes of chunks) {
		if (bytes.includes(0)) throw new FsError("Binary file", "FS_NOT_TEXT");
		yield decode(bytes);
	}
	const end = decode();
	if (end) yield end;
}

async function unsupported(): Promise<never> {
	throw new FsError(
		"This workspace does not support patching, deleting or moving files",
		"FS_IO_ERROR",
	);
}

export default class Files extends dsh.FileSystem {
	static inject = ["durableObject"];
	private readonly sql = this.ctx.durableObject.storage.sql;
	private readonly changes = new EventEmitter();

	constructor(ctx: Context) {
		super(ctx);
		this.sql.exec(`CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, parent TEXT, version TEXT NOT NULL, body BLOB);
      CREATE INDEX IF NOT EXISTS children ON files(parent, path)`);
		this.sql.exec(
			"INSERT OR IGNORE INTO files(path,version) VALUES (?,?)",
			workspaceRoot,
			workspaceRoot,
		);
	}

	private get attachments() {
		return this.ctx.get("workerAttachmentPaths");
	}

	override get sandboxMode(): dsh.FileSystem["sandboxMode"] {
		return "workspace-write";
	}

	async resolve(
		...[path, { cwd, signal } = {}]: Parameters<dsh.FileSystem["resolve"]>
	) {
		signal?.throwIfAborted();
		return targetAt(canonical(path, cwd));
	}

	processPath(target: dsh.FsTarget) {
		return target.targetKey;
	}

	override processPathFromHostPath(path: string) {
		return this.attachments?.lookup(path) ? path : undefined;
	}

	fileUrl(target: dsh.FsTarget) {
		return pathToFileURL(target.targetKey).href;
	}

	contains(parent: dsh.FsTarget, child: dsh.FsTarget) {
		return within(parent.targetKey, child.targetKey);
	}

	async stat(
		{ targetKey: path }: dsh.FsTarget,
		signal?: AbortSignal,
	): Promise<dsh.FsInfo | undefined> {
		signal?.throwIfAborted();
		const ref = this.attachments?.lookup(path);
		if (ref)
			return {
				type: "file",
				size: ref.bytes,
				version: FsVersion(ref.attachmentId),
			};
		const [row] = this.sql.exec<Row>(`${info} WHERE path = ?`, path);
		return row && metadata(row);
	}

	async lstat(
		...[path, { cwd } = {}, signal]: Parameters<dsh.FileSystem["lstat"]>
	) {
		return this.stat(targetAt(canonical(path, cwd)), signal);
	}

	async listDir(target: dsh.FsTarget, signal?: AbortSignal) {
		const entry = await this.stat(target, signal);
		if (!entry) throw new FsError("Directory not found", "FS_NOT_FOUND");
		if (entry.type !== "directory")
			throw new FsError("Not a directory", "FS_NOT_DIRECTORY");
		return Array.from(
			this.sql.exec<Row>(
				`${info} WHERE parent = ? ORDER BY path`,
				target.targetKey,
			),
			(row) => ({
				...metadata(row),
				name: basename(row.path),
				target: targetAt(row.path),
			}),
		);
	}

	override async watch(
		...[{ targetKey }, changed, signal]: Parameters<dsh.FileSystem["watch"]>
	) {
		signal.throwIfAborted();
		this.changes.on(targetKey, changed);
		return async () => {
			this.changes.off(targetKey, changed);
		};
	}

	private async *chunks(
		{ targetKey: path }: dsh.FsTarget,
		signal?: AbortSignal,
		range?: ByteRange,
	) {
		signal?.throwIfAborted();
		const store = this.attachments;
		const ref = store?.lookup(path);
		if (store && ref) return yield* store.read(ref, signal, range);
		const [row] = this.sql.exec<{
			directory: number;
			data: ArrayBuffer | null;
		}>(
			"SELECT body IS NULL AS directory, substr(body, ?, ?) AS data FROM files WHERE path = ?",
			(range?.offset ?? 0) + 1,
			range?.length ?? maxTextBytes,
			path,
		);
		if (!row) throw new FsError("File not found", "FS_NOT_FOUND");
		if (row.directory)
			throw new FsError("Not a regular file", "FS_NOT_REGULAR_FILE");
		yield row.data ? new Uint8Array(row.data) : new Uint8Array();
	}

	async streamText(target: dsh.FsTarget, signal?: AbortSignal) {
		signal?.throwIfAborted();
		return decodeText(this.chunks(target, signal));
	}

	async readText(target: dsh.FsTarget, signal?: AbortSignal) {
		return (await Array.fromAsync(await this.streamText(target, signal))).join(
			"",
		);
	}

	async readBytes(
		target: dsh.FsTarget,
		signal: AbortSignal | undefined,
		maxBytes: number,
		range?: ByteRange,
	) {
		const chunks: Uint8Array[] = [];
		for await (const chunk of this.chunks(target, signal, range)) {
			maxBytes -= chunk.length;
			if (maxBytes < 0)
				throw new FsError("File exceeds the byte limit", "FS_TOO_LARGE");
			chunks.push(chunk);
		}
		return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
	}

	readByteRange(target: dsh.FsTarget, range: ByteRange, signal?: AbortSignal) {
		return this.readBytes(target, signal, range.length, range);
	}

	private mutate(...args: WriteArgs): Promise<dsh.FsWriteOutcome>;
	private mutate(...args: EditArgs): Promise<dsh.FsEditOutcome>;
	private async mutate(
		...[target, change, expected, signal, policy]: WriteArgs | EditArgs
	) {
		signal?.throwIfAborted();
		const path = canonical(target.targetKey);
		if (
			within(attachmentRoot, path) ||
			policy?.mode === "read-only" ||
			(policy?.mode === "workspace-write" &&
				!within(policy.workspaceRoot, path))
		)
			throw new FsError("Workspace write denied", "FS_SANDBOX_DENIED");
		const [row] = this.sql.exec<{
			version: dsh.FsVersion;
			body: string | null;
		}>(
			"SELECT version, CAST(body AS TEXT) AS body FROM files WHERE path = ?",
			path,
		);
		const previous = row?.body;
		if (previous === null)
			throw new FsError("Cannot replace a directory", "FS_NOT_REGULAR_FILE");
		if (
			row &&
			expected &&
			"kind" in expected &&
			expected.kind === "createIfAbsent"
		)
			throw new FsError("Read before overwriting", "FS_NOT_OBSERVED");
		if (expected && "version" in expected && expected.version !== row?.version)
			throw new FsError("File changed since the last read", "FS_STALE_VERSION");
		const body = typeof change === "string" ? change : edit(previous, change);
		if (body.includes("\0") || !body.isWellFormed())
			throw new FsError("Invalid UTF-8 text", "FS_NOT_TEXT");
		const data = new TextEncoder().encode(body);
		if (data.length > maxTextBytes)
			throw new FsError("File exceeds 1 MiB", "FS_TOO_LARGE");
		const version = FsVersion(crypto.randomUUID());
		const changed = [path];
		this.ctx.durableObject.storage.transactionSync(() => {
			for (let dir = dirname(path); dir !== "/"; dir = dirname(dir)) {
				const result = this.sql.exec(
					`INSERT INTO files(path,parent,version) VALUES (?,?,?)
           ON CONFLICT(path) DO UPDATE SET version=excluded.version WHERE body IS NULL`,
					dir,
					dirname(dir),
					version,
				);
				if (!result.rowsWritten)
					throw new FsError(`${dir} is not a directory`, "FS_NOT_DIRECTORY");
				changed.push(dir);
			}
			this.sql.exec(
				"INSERT OR REPLACE INTO files VALUES (?,?,?,?)",
				path,
				dirname(path),
				version,
				data.buffer,
			);
		});
		for (const key of changed) this.changes.emit(key);
		const result = {
			before: previous === undefined ? null : normalize(previous),
			after: normalize(body),
			version,
		};
		return typeof change === "string"
			? { ...result, operation: row ? "update" : "create" }
			: result;
	}

	writeText: dsh.FileSystem["writeText"] = this.mutate;
	editText: dsh.FileSystem["editText"] = this.mutate;
	patchText = unsupported;
	deleteFile = unsupported;
	moveFile = unsupported;
}
