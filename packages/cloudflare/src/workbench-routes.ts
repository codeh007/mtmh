import { assetFiles } from "virtual:mtmh-cloudflare/web";
import { REMOTE_STREAM_MUX_PATH } from "@deepseek-ai/dsh-api-gateway/stream-protocol";
import { API_PATH } from "@deepseek-ai/dsh-client-connection";

export const workbench = "/harness";

export function workbenchRoutes() {
	return [
		{ kind: "exact", path: workbench, handler: "document" },
		{ kind: "exact", path: `${workbench}/`, handler: "canonical" },
		{ kind: "prefix", path: API_PATH, handler: "api" },
		{
			kind: "exact",
			path: REMOTE_STREAM_MUX_PATH,
			upgrade: true,
			handler: "upgrade",
		},
		...Array.from(
			new Set([...assetFiles.keys()].map((key) => key.split("?", 1)[0])),
			(path) =>
				({
					kind: "exact",
					path,
					handler: "asset",
				}) as const,
		),
	] as const;
}
