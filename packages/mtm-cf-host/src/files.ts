import { basename, dirname, resolve } from "node:path/posix";
import { pathToFileURL } from "node:url";
import type { Context } from "@deepseek-ai/cordis";
import {
	FileSystem,
	type FsEditOutcome,
	type FsEditRequest,
	FsError,
	type FsInfo,
	type FsTarget,
	FsTargetKey,
	FsVersion,
	type FsWriteOutcome,
} from "@deepseek-ai/dsh-fs";
import type { WorkspaceAttachments } from "./workspace.ts";

export const workspaceRoot = "/workspace";
export const attachmentRoot = `${workspaceRoot}/.attachments`;
const maxTextBytes = 1024 * 1024;
const within = (root: string, path: string) =>
	path === root || path.startsWith(`${root}/`);
const targetAt = (path: string): FsTarget => ({
	displayPath: path,
	targetKey: FsTargetKey(path),
});
const normalize = (text: string) => text.replaceAll("\r\n", "\n");

type FileRow = { path: string; version: FsVersion; size: number | null };
type Watcher = Parameters<FileSystem["watch"]>[1];
type WriteArgs = Parameters<FileSystem["writeText"]>;
type EditArgs = Parameters<FileSystem["editText"]>;
export type ByteRange = Parameters<FileSystem["readByteRange"]>[1];

export async function realpath(path: string) {
	if (path !== workspaceRoot)
		throw new FsError(
			"Only the shared workspace is available",
			"FS_PERMISSION_DENIED",
		);
	return workspaceRoot;
}

export async function mkdir(path: string) {
	await realpath(path);
}

export async function stat(path: string) {
	await realpath(path);
	return { isDirectory: () => true };
}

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

function metadata({ size, version }: FileRow): FsInfo {
	return size === null
		? { type: "directory", version }
		: { type: "file", size, version };
}

async function* decodeText(chunks: AsyncIterable<Uint8Array>) {
	const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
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

function editText(
	raw: string | undefined,
	{ oldString, newString, replaceAll }: FsEditRequest,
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

async function unsupported(): Promise<never> {
	throw new FsError(
		"This workspace does not support patching, deleting or moving files",
		"FS_IO_ERROR",
	);
}

export function fileSystem(storage: DurableObjectStorage) {
	const { sql } = storage;
	sql.exec(`CREATE TABLE IF NOT EXISTS workspace_files (
    path TEXT PRIMARY KEY, parent TEXT, version TEXT NOT NULL, body BLOB)`);
	sql.exec(
		"CREATE INDEX IF NOT EXISTS workspace_children ON workspace_files(parent, path)",
	);
	sql.exec(
		"INSERT OR IGNORE INTO workspace_files(path,version) VALUES (?,?)",
		workspaceRoot,
		workspaceRoot,
	);
	const watchers = new Map<string, Set<Watcher>>();
	const info =
		"SELECT path, version, length(body) AS size FROM workspace_files";
	const lookup = (path: string) =>
		sql.exec<FileRow>(`${info} WHERE path = ?`, path).toArray().at(0);

	function mutate(...args: WriteArgs): Omit<FsWriteOutcome, "operation">;
	function mutate(...args: EditArgs): FsEditOutcome;
	function mutate(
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
		const row = sql
			.exec<{ version: FsVersion; body: string | null }>(
				"SELECT version, CAST(body AS TEXT) AS body FROM workspace_files WHERE path = ?",
				path,
			)
			.toArray()
			.at(0);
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
		const body =
			typeof change === "string" ? change : editText(previous, change);
		if (body.includes("\0") || !body.isWellFormed())
			throw new FsError("Invalid UTF-8 text", "FS_NOT_TEXT");
		const data = new TextEncoder().encode(body);
		if (data.length > maxTextBytes)
			throw new FsError("File exceeds 1 MiB", "FS_TOO_LARGE");
		const version = FsVersion(crypto.randomUUID());
		const changed = [path];
		storage.transactionSync(() => {
			for (let dir = dirname(path); dir !== "/"; dir = dirname(dir)) {
				const result = sql.exec(
					`INSERT INTO workspace_files(path,parent,version) VALUES (?,?,?)
          ON CONFLICT(path) DO UPDATE SET version=excluded.version WHERE body IS NULL`,
					dir,
					dirname(dir),
					version,
				);
				if (!result.rowsWritten)
					throw new FsError(`${dir} is not a directory`, "FS_NOT_DIRECTORY");
				changed.push(dir);
			}
			sql.exec(
				"INSERT OR REPLACE INTO workspace_files VALUES (?,?,?,?)",
				path,
				dirname(path),
				version,
				data.buffer,
			);
		});
		for (const key of changed)
			for (const notify of watchers.get(key) ?? []) notify();
		return {
			before: previous === undefined ? null : normalize(previous),
			after: normalize(body),
			version,
		};
	}

	return class WorkspaceFileSystem extends FileSystem {
		static inject = ["attachments"];
		declare protected ctx: Context & { attachments: WorkspaceAttachments };

		override get sandboxMode(): FileSystem["sandboxMode"] {
			return "workspace-write";
		}

		async resolve(
			...[path, { cwd, signal } = {}]: Parameters<FileSystem["resolve"]>
		) {
			signal?.throwIfAborted();
			return targetAt(canonical(path, cwd));
		}

		processPath(target: FsTarget) {
			return target.targetKey;
		}

		override processPathFromHostPath(path: string) {
			return this.ctx.attachments.fileAt(path) ? path : undefined;
		}

		fileUrl(target: FsTarget) {
			return pathToFileURL(target.targetKey).href;
		}

		contains(parent: FsTarget, child: FsTarget) {
			return within(parent.targetKey, child.targetKey);
		}

		async stat(
			{ targetKey: path }: FsTarget,
			signal?: AbortSignal,
		): Promise<FsInfo | undefined> {
			signal?.throwIfAborted();
			const ref = this.ctx.attachments.fileAt(path);
			if (ref)
				return {
					type: "file",
					size: ref.bytes,
					version: FsVersion(ref.attachmentId),
				};
			const row = lookup(path);
			return row && metadata(row);
		}

		async lstat(
			...[path, { cwd } = {}, signal]: Parameters<FileSystem["lstat"]>
		) {
			return this.stat(targetAt(canonical(path, cwd)), signal);
		}

		async listDir({ targetKey: path }: FsTarget, signal?: AbortSignal) {
			signal?.throwIfAborted();
			const row = lookup(path);
			if (!row) throw new FsError("Directory not found", "FS_NOT_FOUND");
			if (row.size !== null)
				throw new FsError("Not a directory", "FS_NOT_DIRECTORY");
			return Array.from(
				sql.exec<FileRow>(`${info} WHERE parent = ? ORDER BY path`, path),
				(child) => ({
					...metadata(child),
					name: basename(child.path),
					target: targetAt(child.path),
				}),
			);
		}

		override async watch(
			{ targetKey: path }: FsTarget,
			changed: Watcher,
			signal: AbortSignal,
		) {
			signal.throwIfAborted();
			const listeners = watchers.get(path) ?? new Set<Watcher>();
			listeners.add(changed);
			watchers.set(path, listeners);
			return async () => {
				listeners.delete(changed);
				if (!listeners.size) watchers.delete(path);
			};
		}

		async *chunks(
			{ targetKey: path }: FsTarget,
			signal?: AbortSignal,
			range?: ByteRange,
		) {
			signal?.throwIfAborted();
			const ref = this.ctx.attachments.fileAt(path);
			if (ref) {
				yield* this.ctx.attachments.readFileStream(ref, signal, range);
				return;
			}
			const row = sql
				.exec<{ directory: number; data: ArrayBuffer | null }>(
					`SELECT body IS NULL AS directory, substr(body, ?, ?) AS data FROM workspace_files WHERE path = ?`,
					(range?.offset ?? 0) + 1,
					range?.length ?? maxTextBytes,
					path,
				)
				.toArray()
				.at(0);
			if (!row) throw new FsError("File not found", "FS_NOT_FOUND");
			if (row.directory)
				throw new FsError("Not a regular file", "FS_NOT_REGULAR_FILE");
			yield row.data ? new Uint8Array(row.data) : new Uint8Array();
		}

		async streamText(target: FsTarget, signal?: AbortSignal) {
			signal?.throwIfAborted();
			return decodeText(this.chunks(target, signal));
		}

		async readText(target: FsTarget, signal?: AbortSignal) {
			let text = "";
			for await (const chunk of await this.streamText(target, signal))
				text += chunk;
			return text;
		}

		async readBytes(
			target: FsTarget,
			signal: AbortSignal | undefined,
			maxBytes: number,
			range?: ByteRange,
		) {
			const chunks: Uint8Array<ArrayBuffer>[] = [];
			let size = 0;
			for await (const chunk of this.chunks(target, signal, range)) {
				size += chunk.length;
				if (size > maxBytes)
					throw new FsError("File exceeds the byte limit", "FS_TOO_LARGE");
				chunks.push(chunk);
			}
			return chunks.length === 1
				? chunks[0]
				: new Uint8Array(await new Blob(chunks).arrayBuffer());
		}

		readByteRange(target: FsTarget, range: ByteRange, signal?: AbortSignal) {
			return this.readBytes(target, signal, range.length, range);
		}

		async writeText(...args: WriteArgs): Promise<FsWriteOutcome> {
			const result = mutate(...args);
			return {
				...result,
				operation: result.before === null ? "create" : "update",
			};
		}

		async editText(...args: EditArgs) {
			return mutate(...args);
		}

		patchText: FileSystem["patchText"] = unsupported;
		deleteFile: FileSystem["deleteFile"] = unsupported;
		moveFile: FileSystem["moveFile"] = unsupported;
	};
}
