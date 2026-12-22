import { createWorkerClient } from "mtmh-worker-client";
import type { z } from "zod";
import type { GomtmSession } from "../session.js";

type Options = {
	method?: "POST" | "PUT" | "DELETE";
	body?: object;
	signal?: AbortSignal;
};

export function createRequests(session: GomtmSession, lifetime: AbortSignal) {
	const { signal, json } = createWorkerClient(session, lifetime);
	function request<T>(
		path: string,
		schema: z.ZodType<T>,
		options: Options = {},
	) {
		return json(path, schema, {
			signal: options.signal,
			method: options.method ?? "GET",
			...(options.body && {
				headers: { "content-type": "application/json" },
				body: JSON.stringify(options.body),
			}),
		});
	}
	return { signal, request };
}

export type Requests = ReturnType<typeof createRequests>;
