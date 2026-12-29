import type { FileAttachmentRef } from "@deepseek-ai/dsh-attachment/types";
import type { ChatNode } from "@deepseek-ai/dsh-client-ui-chat/client";
import type { ConversationNodeDefinitionInput } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {
	PropsLocale,
	PropsRuntime,
} from "@deepseek-ai/dsh-client-ui-slots/client";
import { useState } from "react";

export const locale = "mtmh-attachments";
export const labels = {
	en: {
		download: "Download {name}",
		restore:
			"Can’t open {name}. Check your access and restore the original storage connection.",
		unavailable: "Can’t open {name}. Check your connection.",
		retry: "Retry",
	},
	zh: {
		download: "下载 {name}",
		restore: "无法读取 {name}。请检查访问权限，并恢复原存储连接。",
		unavailable: "无法读取 {name}。请检查网络连接。",
		retry: "重试",
	},
};

type Files = readonly FileAttachmentRef[];
declare module "@deepseek-ai/dsh-client-ui-chat/client" {
	interface ChatNodeDataMap {
		[locale]: Files;
	}
}

declare module "@deepseek-ai/dsh-client-ui-slots/client" {
	interface LocaleNamespaceMap {
		[locale]: keyof typeof labels.en;
	}
	interface ResourceProtocolMap {
		[locale]: "file" | "audio" | "video" | "restore" | "unavailable";
	}
}

export const history: ConversationNodeDefinitionInput<Files> = {
	kind: locale,
	target: "chat",
	match: {
		"user/message": (event) =>
			event.type === "user/message" &&
			event.surfaceOp === "append" &&
			event.data.source.kind === "user" &&
			event.data.content.some((block) => block.type === "file")
				? { id: String(event.data.id), role: "start" }
				: null,
	},
	start(_, { event }) {
		if (event.type !== "user/message")
			throw new Error("Expected a user message");
		const files = new Map<string, FileAttachmentRef>();
		for (const block of event.data.content) {
			if (block.type !== "file") continue;
			const file = block.attachment;
			files.set(`${file.attachmentId}:${file.name}`, file);
		}
		return [...files.values()];
	},
	update: ({ state }) => state,
	buildViewNode({ key, id, start, state }): ChatNode<typeof locale> | null {
		if (!start || !state) return null;
		return {
			key,
			kind: locale,
			id,
			target: "chat",
			anchorSeq: start.event.seq,
			location: start.location,
			visibility: "visible",
			groupTree: "turn",
			data: state,
		};
	},
};

type Props = PropsRuntime<"conversation.chat.node", typeof locale> &
	PropsLocale<typeof locale>;
const link = {
	color: "var(--dsw-alias-state-business-primary)",
	textDecoration: "underline",
};

const loginId = (globalThis as { __MTM_LOGIN__?: string }).__MTM_LOGIN__;

export function fileUrl(search: string) {
	const path = `api/session/file${search}`;
	if (!loginId) return path;
	const url = new URL(path, location.origin);
	url.searchParams.set("loginId", loginId);
	return url.href;
}

function Attachment({
	query,
	name,
	t,
	useResource,
}: Pick<Props, "t" | "useResource"> & { query: string; name: string }) {
	const [retry, setRetry] = useState(false);
	const { value: kind } = useResource<typeof locale>(
		`dsh-resource://${locale}/file?${query}#${retry}`,
	);
	if (kind === "restore" || kind === "unavailable") {
		return (
			<div role="status">
				{t(kind, { name })}{" "}
				<button type="button" style={link} onClick={() => setRetry(!retry)}>
					{t("retry")}
				</button>
			</div>
		);
	}
	const url = fileUrl(`?${query}`);
	const Media = kind === "audio" || kind === "video" ? kind : null;
	return (
		<div>
			{Media && (
				<Media
					src={url}
					controls
					playsInline
					preload="none"
					aria-label={name}
					style={{
						display: "block",
						maxWidth: "100%",
						maxHeight: "50vh",
						marginLeft: "auto",
					}}
				/>
			)}
			<a href={`${url}&download=1`} download={name} style={link}>
				{t("download", { name })}
			</a>
		</div>
	);
}

export function History({ sessionId, node, t, useResource }: Props) {
	return (
		<div
			style={{
				textAlign: "right",
				marginLeft: "auto",
				maxWidth: "min(100%, 32rem)",
				overflowWrap: "anywhere",
				fontSize: "var(--dsh-content-font-size-secondary, 13px)",
			}}
		>
			{node.data.map(({ attachmentId, name }) => {
				const query = new URLSearchParams({
					sessionId,
					seq: String(node.anchorSeq),
					attachmentId,
					name,
				}).toString();
				return (
					<Attachment
						key={query}
						query={query}
						name={name}
						t={t}
						useResource={useResource}
					/>
				);
			})}
		</div>
	);
}
