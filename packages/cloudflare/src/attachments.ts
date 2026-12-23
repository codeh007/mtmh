import { createHash } from "node:crypto";
import type { Context } from "@deepseek-ai/cordis";
import * as dsh from "@deepseek-ai/dsh-attachment";
import { attachmentRoot } from "./paths.ts";
import type {} from "./platform.ts";

const chunkBytes = 1024 * 1024;
const maxUpload = 5 * chunkBytes;
const digest = (bytes: Uint8Array) =>
	createHash("sha256").update(bytes).digest("hex");
const validId = (id: string) => /^sha256:[a-f0-9]{64}$/u.test(id);
const corrupt = () =>
	new dsh.AttachmentError(
		"Attachment integrity check failed",
		"ATTACHMENT_CORRUPT",
	);
const tooLarge = () =>
	new dsh.AttachmentError("File exceeds 5 MiB", "ATTACHMENT_WRITE_FAILED");
type Upload = Omit<dsh.SaveFileStreamAttachment, "data"> & {
	data: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
};
type ByteRange = { offset: number; length: number };

export default class Attachments extends dsh.AttachmentStore {
	static inject = ["durableObject"];
	private readonly storage = this.ctx.durableObject.storage;
	readonly imageLimits = {
		mediaTypes: [],
		maxImageBytes: 1,
		maxMessageImageBytes: 1,
		maxImagesPerMessage: 1,
		maxImageDimension: 1,
		maxImagePixels: 1,
	};

	constructor(ctx: Context) {
		super(ctx);
		const { sql } = this.storage;
		sql.exec(`CREATE TABLE IF NOT EXISTS attachment_chunks (
      id TEXT, part INTEGER, digest TEXT NOT NULL, body BLOB NOT NULL, PRIMARY KEY (id, part)) WITHOUT ROWID`);
		sql.exec("DELETE FROM attachment_chunks WHERE id GLOB 'pending:*'");
		ctx.provide("workerAttachmentPaths", {
			lookup: (path) => this.fileAt(path),
			read: (ref, signal, range) => this.readFileStream(ref, signal, range),
		});
	}

	async validateImage(): Promise<never> {
		throw new dsh.AttachmentError(
			"Image processing is unavailable",
			"UNSUPPORTED_IMAGE_TYPE",
		);
	}
	saveImage = this.validateImage;
	readImage = this.validateImage;

	override async admitEncodedFile(input: dsh.EncodedFileAttachment) {
		if (input.data.length > Math.ceil(maxUpload / 3) * 4) throw tooLarge();
		return super.admitEncodedFile(input);
	}

	override saveFile({ data, name }: dsh.SaveFileAttachment) {
		return this.saveFileStream({ data: [data], name });
	}

	override async saveFileStream({
		data,
		name,
		signal,
	}: Upload): Promise<dsh.FileAttachmentRef> {
		const { sql, kv } = this.storage;
		const pending = `pending:${crypto.randomUUID()}`;
		const hash = createHash("sha256");
		const block = new Uint8Array(chunkBytes);
		let bytes = 0;
		let used = 0;
		let part = 0;
		const flush = () => {
			const chunk = block.subarray(0, used);
			sql.exec(
				"INSERT INTO attachment_chunks VALUES (?,?,?,?)",
				pending,
				part++,
				digest(chunk),
				chunk,
			);
			used = 0;
		};
		try {
			signal?.throwIfAborted();
			for await (const input of data) {
				signal?.throwIfAborted();
				bytes += input.byteLength;
				if (bytes > maxUpload) throw tooLarge();
				hash.update(input);
				for (let offset = 0; offset < input.length; ) {
					const slice = input.subarray(offset, offset + chunkBytes - used);
					block.set(slice, used);
					offset += slice.length;
					used += slice.length;
					if (used === chunkBytes) flush();
				}
			}
			signal?.throwIfAborted();
			if (used) flush();
			const attachmentId = dsh.AttachmentId(`sha256:${hash.digest("hex")}`);
			const leaf = name
				?.split(/[\\/]/u)
				.pop()
				?.replace(/[\p{C}<>:"|?*]/gu, "")
				.trim()
				.slice(0, 128)
				.replace(/[. ]+$/u, "");
			const ref = { attachmentId, bytes, name: leaf || "file" };
			const path = this.fileHostPath(ref);
			this.storage.transactionSync(() => {
				if (kv.get(path) !== undefined) return;
				sql.exec(
					"UPDATE attachment_chunks SET id = ? WHERE id = ?",
					attachmentId,
					pending,
				);
				kv.put(path, bytes);
			});
			return ref;
		} finally {
			sql.exec("DELETE FROM attachment_chunks WHERE id = ?", pending);
		}
	}

	override fileHostPath({ attachmentId, bytes }: dsh.FileAttachmentRef) {
		if (
			!validId(attachmentId) ||
			!Number.isSafeInteger(bytes) ||
			bytes < 0 ||
			bytes > maxUpload
		)
			throw new dsh.AttachmentError(
				"Invalid attachment reference",
				"INVALID_ATTACHMENT_REF",
			);
		return `${attachmentRoot}/${attachmentId}`;
	}

	private fileAt(path: string) {
		if (!path.startsWith(`${attachmentRoot}/`)) return;
		const id = path.slice(attachmentRoot.length + 1);
		if (!validId(id)) return;
		const bytes = this.storage.kv.get<number>(path);
		return bytes === undefined
			? undefined
			: { attachmentId: dsh.AttachmentId(id), bytes, name: "file" };
	}

	override async *readFileStream(
		ref: dsh.FileAttachmentRef,
		signal?: AbortSignal,
		range?: ByteRange,
	) {
		signal?.throwIfAborted();
		const { sql, kv } = this.storage;
		const bytes = kv.get<number>(this.fileHostPath(ref));
		if (bytes === undefined)
			throw new dsh.AttachmentError(
				"Attachment not found",
				"ATTACHMENT_NOT_FOUND",
			);
		if (ref.bytes !== bytes) throw corrupt();
		const start = range?.offset ?? 0;
		const end = Math.min(ref.bytes, start + (range?.length ?? ref.bytes));
		const hash = range ? undefined : createHash("sha256");
		for (
			let part = Math.floor(start / chunkBytes);
			part * chunkBytes < end;
			part++
		) {
			signal?.throwIfAborted();
			const [row] = sql.exec<{ body: ArrayBuffer; digest: string }>(
				"SELECT body, digest FROM attachment_chunks WHERE id = ? AND part = ?",
				ref.attachmentId,
				part,
			);
			if (!row)
				throw new dsh.AttachmentError(
					"Attachment block not found",
					"ATTACHMENT_NOT_FOUND",
				);
			const offset = part * chunkBytes;
			const block = new Uint8Array(row.body);
			if (
				block.length !== Math.min(chunkBytes, ref.bytes - offset) ||
				digest(block) !== row.digest
			)
				throw corrupt();
			hash?.update(block);
			yield block.subarray(Math.max(0, start - offset), end - offset);
		}
		if (hash && `sha256:${hash.digest("hex")}` !== ref.attachmentId)
			throw corrupt();
	}
}
