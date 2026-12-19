import type { z } from "zod";
import type { GomtmSession } from "../session.js";
import { errorCode } from "./shared.js";

type Options = {
	method?: "POST" | "PUT" | "DELETE";
	body?: object;
	signal?: AbortSignal;
};

export function createRequests(session: GomtmSession, lifetime: AbortSignal) {
	const signal = AbortSignal.any([session.signal, lifetime]);
	async function request<T>(
		path: string,
		schema: z.ZodType<T>,
		options: Options = {},
	) {
		const active = options.signal
			? AbortSignal.any([signal, options.signal])
			: signal;
		active.throwIfAborted();
		const response = await session.fetch(path, {
			signal: active,
			method: options.method ?? "GET",
			...(options.body && {
				headers: { "content-type": "application/json" },
				body: JSON.stringify(options.body),
			}),
		});
		active.throwIfAborted();
		if (!response.ok) {
			const code = errorCode(await response.json().catch(() => null));
			active.throwIfAborted();
			throw Object.assign(new Error(`HTTP ${response.status}`), {
				code,
				status: response.status,
			});
		}
		const data = await response.json();
		active.throwIfAborted();
		return schema.parse(data);
	}
	return { signal, request };
}

export type Requests = ReturnType<typeof createRequests>;
