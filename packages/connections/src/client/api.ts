import { createWorkerClient } from "mtmh-worker-client";
import { z } from "zod";
import {
	connectionBasePath,
	connectionRoutes,
} from "../connection-contract.js";
import type { GomtmSession } from "../session.js";

const modules = z.object({ visibleModules: z.array(z.string()) });

export function createRequests(
	session: GomtmSession,
	lifetime: AbortSignal,
	moduleClosed?: () => void,
) {
	const { read, json } = createWorkerClient(
		session,
		lifetime,
		({ status, code }) => {
			if (status === 403 && code === "module_closed") moduleClosed?.();
		},
	);
	const pathFor = (id: string) =>
		`${connectionBasePath}/${encodeURIComponent(id)}`;
	return {
		async visible(signal: AbortSignal) {
			const { visibleModules } = await json("/api/modules", modules, {
				signal,
			});
			return visibleModules.includes("connections");
		},
		list(cursor: string | null, signal: AbortSignal) {
			const query =
				cursor === null ? "" : `?${new URLSearchParams({ cursor })}`;
			return json(connectionBasePath + query, connectionRoutes.list.response, {
				signal,
			});
		},
		detail(id: string, signal: AbortSignal) {
			return json(pathFor(id), connectionRoutes.get.response, { signal });
		},
		async authorize() {
			const { url } = await json(
				`${connectionBasePath}/authorize`,
				connectionRoutes.authorize.response,
				{
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ provider: "github" }),
				},
			);
			const target = new URL(url);
			if (
				target.origin !== "https://github.com" ||
				target.pathname !== "/login/oauth/authorize" ||
				target.username ||
				target.password
			) {
				throw new Error("Unexpected GitHub authorization destination");
			}
			return target.href;
		},
		disconnect(id: string) {
			return read(pathFor(id), { method: "DELETE" }, (response) => {
				if (response.status !== 204)
					throw new Error("Unexpected disconnect response");
			});
		},
	};
}

export type Requests = ReturnType<typeof createRequests>;
