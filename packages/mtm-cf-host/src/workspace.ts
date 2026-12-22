import { createHash } from "node:crypto";
import type { Context } from "@deepseek-ai/cordis";
import AttachmentStore, {
	AttachmentError,
	AttachmentId,
	type EncodedFileAttachment,
	type FileAttachmentRef,
	type ImageAttachmentLimits,
	type SaveFileAttachment,
	type SaveFileStreamAttachment,
} from "@deepseek-ai/dsh-attachment";
import type { ConnectionRpcResult } from "@deepseek-ai/dsh-client-connection";
import type {
	FileUploadValue,
	ImageUploadValue,
} from "@deepseek-ai/dsh-client-file-upload";
import { SessionId } from "@deepseek-ai/dsh-session";
import type { Principal } from "@deepseek-ai/dsh-typert-protocol";
import {
	attachmentRoot,
	type ByteRange,
	fileSystem,
	workspaceRoot,
} from "./files.ts";

export { workspaceRoot };

type AttachmentObjects = {
	get(id: string): Promise<ArrayBuffer | null>;
	put(id: string, bytes: Uint8Array<ArrayBuffer>): Promise<void>;
};
type AttachmentEntry = { bytes: number; parts: string[] };
type FileStream = Omit<SaveFileStreamAttachment, "data"> & {
	data: SaveFileStreamAttachment["data"] | Iterable<Uint8Array>;
};
export type WorkspaceAttachments = InstanceType<ReturnType<typeof attachments>>;

const chunkBytes = 1024 * 1024;
const maxUpload = 5 * chunkBytes;
const digest = (bytes: Uint8Array) =>
	createHash("sha256").update(bytes).digest("hex");
const validId = (id: string) => /^sha256:[a-f0-9]{64}$/u.test(id);
const corrupt = () =>
	new AttachmentError(
		"Attachment integrity check failed",
		"ATTACHMENT_CORRUPT",
	);
const tooLarge = () =>
	new AttachmentError("File exceeds 5 MiB", "ATTACHMENT_WRITE_FAILED");

async function* chunks(data: FileStream["data"], signal?: AbortSignal) {
	let block = new Uint8Array(chunkBytes);
	let used = 0;
	let size = 0;
	for await (const input of data) {
		signal?.throwIfAborted();
		size += input.byteLength;
		if (size > maxUpload) throw tooLarge();
		for (let offset = 0; offset < input.length; ) {
			const part = input.subarray(offset, offset + block.length - used);
			block.set(part, used);
			offset += part.length;
			used += part.length;
			if (used === block.length) {
				yield block;
				block = new Uint8Array(chunkBytes);
				used = 0;
			}
		}
	}
	if (used) yield block.slice(0, used);
}

function attachments(
	{ kv }: DurableObjectStorage,
	objects?: AttachmentObjects,
) {
	return class CloudAttachments extends AttachmentStore {
		readonly enabled = !!objects;
		readonly imageLimits: ImageAttachmentLimits = {
			mediaTypes: [],
			maxImageBytes: 1,
			maxMessageImageBytes: 1,
			maxImagesPerMessage: 1,
			maxImageDimension: 1,
			maxImagePixels: 1,
		};

		async validateImage(): Promise<never> {
			throw new AttachmentError(
				"Image processing is unavailable",
				"UNSUPPORTED_IMAGE_TYPE",
			);
		}
		saveImage = this.validateImage;
		readImage = this.validateImage;

		override async admitEncodedFile(input: EncodedFileAttachment) {
			if (input.data.length > Math.ceil(maxUpload / 3) * 4) throw tooLarge();
			return super.admitEncodedFile(input);
		}

		override saveFile({ data, name }: SaveFileAttachment) {
			return this.saveFileStream({ data: [data], name });
		}

		override async saveFileStream({
			data,
			name,
			signal,
		}: FileStream): Promise<FileAttachmentRef> {
			if (!objects)
				throw new AttachmentError(
					"Uploads are unavailable",
					"ATTACHMENT_FILES_UNSUPPORTED",
				);
			const hash = createHash("sha256");
			const parts: string[] = [];
			let bytes = 0;
			for await (const block of chunks(data, signal)) {
				signal?.throwIfAborted();
				hash.update(block);
				bytes += block.length;
				const key = digest(block);
				try {
					await objects.put(key, block);
				} catch (cause) {
					throw new AttachmentError(
						"Could not store attachment",
						"ATTACHMENT_WRITE_FAILED",
						{ cause },
					);
				}
				parts.push(key);
			}
			signal?.throwIfAborted();
			const attachmentId = AttachmentId(`sha256:${hash.digest("hex")}`);
			const leaf = name
				?.split(/[\\/]/u)
				.pop()
				?.replace(/[\p{C}<>:"|?*]/gu, "")
				.trim()
				.slice(0, 128)
				.replace(/[. ]+$/u, "");
			const ref = { attachmentId, bytes, name: leaf || "file" };
			kv.put<AttachmentEntry>(this.fileHostPath(ref), { bytes, parts });
			return ref;
		}

		override fileHostPath({ attachmentId, bytes }: FileAttachmentRef) {
			if (
				!validId(attachmentId) ||
				!Number.isSafeInteger(bytes) ||
				bytes < 0 ||
				bytes > maxUpload
			)
				throw new AttachmentError(
					"Invalid attachment reference",
					"INVALID_ATTACHMENT_REF",
				);
			return `${attachmentRoot}/${attachmentId}`;
		}

		fileAt(path: string): FileAttachmentRef | undefined {
			if (!objects || !path.startsWith(`${attachmentRoot}/`)) return;
			const id = path.slice(attachmentRoot.length + 1);
			if (!validId(id)) return;
			const entry = kv.get<AttachmentEntry>(path);
			return (
				entry && {
					attachmentId: AttachmentId(id),
					bytes: entry.bytes,
					name: "file",
				}
			);
		}

		override async *readFileStream(
			ref: FileAttachmentRef,
			signal?: AbortSignal,
			range?: ByteRange,
		) {
			signal?.throwIfAborted();
			const entry = kv.get<AttachmentEntry>(this.fileHostPath(ref));
			if (!objects || !entry)
				throw new AttachmentError(
					"Attachment not found",
					"ATTACHMENT_NOT_FOUND",
				);
			if (
				ref.bytes !== entry.bytes ||
				entry.parts.length !== Math.ceil(ref.bytes / chunkBytes)
			)
				throw corrupt();
			const start = range?.offset ?? 0;
			const end = Math.min(ref.bytes, start + (range?.length ?? ref.bytes));
			const hash = range ? undefined : createHash("sha256");
			for (
				let offset = Math.floor(start / chunkBytes) * chunkBytes;
				offset < end;
				offset += chunkBytes
			) {
				signal?.throwIfAborted();
				const key = entry.parts[offset / chunkBytes];
				const body = await objects.get(key).catch((cause) => {
					throw new AttachmentError(
						"Could not read attachment",
						"ATTACHMENT_READ_FAILED",
						{ cause },
					);
				});
				signal?.throwIfAborted();
				if (!body)
					throw new AttachmentError(
						"Attachment block not found",
						"ATTACHMENT_NOT_FOUND",
					);
				const block = new Uint8Array(body);
				if (
					block.byteLength !== Math.min(chunkBytes, ref.bytes - offset) ||
					digest(block) !== key
				)
					throw corrupt();
				hash?.update(block);
				yield block.subarray(Math.max(0, start - offset), end - offset);
			}
			if (hash && `sha256:${hash.digest("hex")}` !== ref.attachmentId)
				throw corrupt();
		}
	};
}

export function workspace(
	storage: DurableObjectStorage,
	env: { ATTACHMENTS?: AttachmentObjects },
) {
	return {
		attachment: attachments(storage, env.ATTACHMENTS),
		fs: fileSystem(storage),
	};
}

export async function initializeWorkspace({ workspaceRegistry }: Context) {
	const shared = await workspaceRegistry.initializeDefault(
		async () => workspaceRoot,
	);
	return (shared ?? (await workspaceRegistry.create(workspaceRoot))).id;
}

export async function uploadFile(
	ctx: Context,
	principal: Principal,
	request: Request,
	params: URLSearchParams,
) {
	const sessionId = SessionId(params.get("sessionId") ?? "");
	if (
		request.method !== "POST" ||
		!sessionId ||
		ctx.remoteAccess.decide({
			principal,
			action: "fileUploads/upload",
			resources: [{ kind: "session", id: sessionId }],
		}).kind !== "allow"
	)
		return new Response("Forbidden", { status: 403 });
	const { attachments } = ctx;
	if (!("enabled" in attachments) || !attachments.enabled)
		return new Response("Uploads unavailable", { status: 503 });
	if (Number(request.headers.get("content-length")) > maxUpload)
		return new Response("File exceeds 5 MiB", { status: 413 });
	if (
		request.headers
			.get("content-type")
			?.split(";", 1)[0]
			.trim()
			.toLowerCase() !== "application/octet-stream"
	)
		return new Response("content type must be application/octet-stream", {
			status: 415,
		});

	async function* data() {
		if (request.body) yield* request.body.values({ preventCancel: true });
	}
	const name = params.get("name");
	const mediaType = params.get("mediaType");
	const upload = {
		sessionId,
		data: data(),
		signal: request.signal,
		...(name !== null && { name }),
	};
	let result: ConnectionRpcResult<FileUploadValue | ImageUploadValue>;
	try {
		const value =
			mediaType === null
				? await ctx.fileUploads.uploadStream(upload)
				: await ctx.fileUploads.uploadImageStream({ ...upload, mediaType });
		result = { ok: true, value };
	} catch (cause) {
		result = { ok: false, error: ctx.typertGateway.wireStream.failure(cause) };
	}
	return Response.json(result, {
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
		},
	});
}
