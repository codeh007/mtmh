import { z } from "zod";
import {
	connectionBasePath,
	connectionRoutes,
} from "../connection-contract.js";
import type { GomtmSession } from "../session.js";

const modules = z.object({ visibleModules: z.array(z.string()) });
const errorBody = z.object({ code: z.string() });

export class RequestError extends Error {
	constructor(
		readonly status: number,
		readonly code?: string,
	) {
		super(code ?? `HTTP ${status}`);
	}
}

export function createRequests(
	session: GomtmSession,
	lifetime: AbortSignal,
	moduleClosed?: () => void,
) {
	const scope = AbortSignal.any([session.signal, lifetime]);
	async function request(path: string, init: RequestInit = {}) {
		const signal = init.signal ? AbortSignal.any([scope, init.signal]) : scope;
		signal.throwIfAborted();
		const response = await session.fetch(path, { ...init, signal });
		signal.throwIfAborted();
		if (!response.ok) {
			const error = errorBody.safeParse(
				await response.json().catch(() => null),
			);
			signal.throwIfAborted();
			const code = error.data?.code;
			if (response.status === 403 && code === "module_closed") moduleClosed?.();
			throw new RequestError(response.status, code);
		}
		return { response, signal };
	}

	async function read<T>(
		schema: z.ZodType<T>,
		path: string,
		init?: RequestInit,
	) {
		const { response, signal } = await request(path, init);
		const body = await response.json();
		signal.throwIfAborted();
		return schema.parse(body);
	}
	const pathFor = (id: string) =>
		`${connectionBasePath}/${encodeURIComponent(id)}`;
	return {
		async visible(signal: AbortSignal) {
			const { visibleModules } = await read(modules, "/api/modules", {
				signal,
			});
			return visibleModules.includes("connections");
		},
		list(cursor: string | null, signal: AbortSignal) {
			const query =
				cursor === null ? "" : `?${new URLSearchParams({ cursor })}`;
			return read(connectionRoutes.list.response, connectionBasePath + query, {
				signal,
			});
		},
		detail(id: string, signal: AbortSignal) {
			return read(connectionRoutes.get.response, pathFor(id), { signal });
		},
		async authorize() {
			const { url } = await read(
				connectionRoutes.authorize.response,
				`${connectionBasePath}/authorize`,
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
		async disconnect(id: string) {
			const { response } = await request(pathFor(id), { method: "DELETE" });
			if (response.status !== 204)
				throw new Error("Unexpected disconnect response");
		},
	};
}

export type Requests = ReturnType<typeof createRequests>;
