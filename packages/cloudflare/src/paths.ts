import type { FileAttachmentRef } from "@deepseek-ai/dsh-attachment";

export const workspaceRoot = "/workspace";
export const attachmentRoot = `${workspaceRoot}/.attachments`;

declare module "@deepseek-ai/cordis" {
	interface Context {
		workerAttachmentPaths: {
			lookup(path: string): FileAttachmentRef | undefined;
			read(
				ref: FileAttachmentRef,
				signal?: AbortSignal,
				range?: { offset: number; length: number },
			): AsyncIterable<Uint8Array>;
		};
	}
}
