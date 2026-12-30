import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-api-remote-access";
import type { FileAttachmentRef } from "@deepseek-ai/dsh-attachment";
import type {} from "@deepseek-ai/dsh-client-connection";
import type {
	Session,
	SessionEvent,
	SessionId,
	SessionLogOffset,
} from "@deepseek-ai/dsh-session";
import type {} from "@deepseek-ai/dsh-session-persistence";
import {
	defineTool,
	ToolArgsError,
	ToolContextUnavailableError,
} from "@deepseek-ai/dsh-tools";
import { fileResponse, privateHeaders } from "./files.ts";

declare module "@deepseek-ai/cordis" {
	interface Events {
		"attachment-history/source"(
			sessionId: SessionId,
			ref: FileAttachmentRef,
		): string | undefined;
	}
}

const digestId = /^sha256:[0-9a-f]{64}$/u;
const textLimit = 16 * 1024;
const validName = (name: string) =>
	name && !/[\\/:]|(?=\p{ASCII})\p{Cc}|[. ]$/u.test(name);

function files(seq: number, event: SessionEvent | undefined, name: string) {
	if (
		event?.seq !== seq ||
		event.type !== "user/message" ||
		event.surfaceOp !== "append" ||
		event.data.source.kind !== "user"
	)
		return [];
	return event.data.content.flatMap((block) => {
		if (block?.type !== "file") return [];
		const ref = block.attachment;
		return ref?.name === name &&
			typeof ref.attachmentId === "string" &&
			digestId.test(ref.attachmentId) &&
			Number.isSafeInteger(ref.bytes) &&
			ref.bytes >= 0
			? [ref]
			: [];
	});
}

async function recentFile(
	session: Session,
	name: string,
	prefix: string,
	signal: AbortSignal,
) {
	signal.throwIfAborted();
	const nodes: readonly number[] = session.surface.nodes.slice(-128);
	const matches = await Promise.all(
		nodes.map(async (seq) => {
			const [event] = await session.readEvents(
				seq as SessionLogOffset,
				(seq + 1) as SessionLogOffset,
			);
			return files(seq, event, name);
		}),
	);
	signal.throwIfAborted();
	let selected: FileAttachmentRef | undefined;
	for (const ref of matches.flat()) {
		if (!ref.attachmentId.startsWith(prefix)) continue;
		if (selected && selected.attachmentId !== ref.attachmentId)
			throw new ToolArgsError([
				"Multiple attachments match; specify the eight-digit digest",
			]);
		selected = ref;
	}
	return selected;
}

async function* readFile(
	ctx: Context,
	ref: FileAttachmentRef,
	signal: AbortSignal,
) {
	signal.throwIfAborted();
	let remaining = ref.bytes;
	for await (const chunk of ctx.attachments.readFileStream(ref, signal)) {
		signal.throwIfAborted();
		remaining -= chunk.length;
		if (remaining < 0) throw new Error("Attachment exceeds its recorded size");
		if (chunk.length) yield chunk;
	}
	signal.throwIfAborted();
	if (remaining) throw new Error("Incomplete attachment");
}

async function sessionFile(ctx: Context, request: Request) {
	const url = new URL(request.url);
	const params = url.searchParams;
	const id = params.get("sessionId") as SessionId | null;
	const name = params.get("name") ?? "";
	const attachmentId = params.get("attachmentId") ?? "";
	const sequence = params.get("seq") ?? "";
	const seq = Number(sequence);
	const missing = () =>
		new Response(null, { status: 404, headers: privateHeaders });
	if (
		!id ||
		!validName(name) ||
		!digestId.test(attachmentId) ||
		!/^\d{1,16}$/u.test(sequence) ||
		!Number.isSafeInteger(seq) ||
		ctx.remoteAccess.decide({
			principal: { kind: "owner" },
			action: "session/events",
			resources: [{ kind: "session", id }],
		}).kind !== "allow"
	)
		return missing();
	const { signal } = request;
	try {
		signal.throwIfAborted();
		await using handle = await ctx.sessionPersistence.open(id, "read", {
			signal,
		});
		if (handle.id !== id || handle.header.id !== id) return missing();
		const { events } = await handle.read(seq, 1, { signal });
		const ref = files(seq, events[0], name).find(
			(file) => file.attachmentId === attachmentId,
		);
		if (!ref) return missing();
		signal.throwIfAborted();
		const download = params.get("download") === "1";
		const source = ctx.bail("attachment-history/source", id, ref);
		if (source !== undefined) {
			if (!/^\/(?!\/)/u.test(source) || /[\\#\p{Cc}]/u.test(source))
				return missing();
			const target = new URL(source, url);
			if (target.origin !== url.origin || target.pathname.startsWith("//"))
				return missing();
			if (download) target.searchParams.set("download", "1");
			return new Response(null, {
				status: 307,
				headers: {
					...privateHeaders,
					location: target.pathname + target.search,
				},
			});
		}
		return await fileResponse(
			request,
			ref,
			download,
			readFile(ctx, ref, signal),
		);
	} catch (error) {
		if (
			error instanceof Error &&
			(error.name === "SessionPersistenceNotFoundError" ||
				("code" in error &&
					(error.code === "ATTACHMENT_NOT_FOUND" ||
						error.code === "INVALID_ATTACHMENT_REF")))
		)
			return missing();
		throw error;
	}
}

export const inject = [
	"connection",
	"remoteAccess",
	"sessionPersistence",
	"attachments",
	"tools",
];

export function apply(ctx: Context) {
	ctx.tools.register(
		defineTool({
			name: "read_attachment",
			description:
				"Read a UTF-8 text file up to 16 KiB attached to a recent user message in this conversation, even if its file handle has no readable path. Attachments are not workspace paths.",
			parameters: {
				name: {
					type: "string",
					required: true,
					description: "Exact attachment name from its file handle.",
				},
				digest: {
					type: "string",
					description:
						"The eight lowercase hex digits shown after sha256: to disambiguate a name.",
				},
			},
			output: {
				schema: { type: "string" },
				render: (_args, text) => [{ type: "text", text }],
			},
			async execute({ name, digest }, { agent, parent, host, signal }) {
				if (
					!agent ||
					parent?.host ||
					host ||
					agent.session.header.origin === "subagent"
				)
					throw new ToolContextUnavailableError(
						"read_attachment requires a local conversation tool call",
					);
				if (
					!validName(name) ||
					(digest !== undefined && !/^[a-f0-9]{8}$/u.test(digest))
				)
					throw new ToolArgsError([
						"Expected an attachment name and optionally its eight-digit digest",
					]);
				const ref = await recentFile(
					agent.session,
					name,
					`sha256:${digest ?? ""}`,
					signal,
				);
				if (!ref)
					throw new ToolArgsError([
						"No matching attachment in this conversation's recent messages",
					]);
				if (ref.bytes > textLimit)
					throw new ToolArgsError([
						"Attachment exceeds 16 KiB; use the history download",
					]);
				const bytes = new Uint8Array(ref.bytes);
				let size = 0;
				for await (const chunk of readFile(ctx, ref, signal)) {
					bytes.set(chunk, size);
					size += chunk.length;
				}
				const notText = () =>
					new ToolArgsError(["Attachment is not UTF-8 text"]);
				if (bytes.includes(0)) throw notText();
				try {
					return (
						new TextDecoder("utf-8", { fatal: true }).decode(bytes) ||
						"(Empty file)"
					);
				} catch {
					throw notText();
				}
			},
		}),
	);
	ctx.connection.fetch.register({
		path: "/api/session/file",
		methods: ["GET", "HEAD"],
		requestBody: "buffered",
		fetch: (request) => sessionFile(ctx, request),
	});
}
