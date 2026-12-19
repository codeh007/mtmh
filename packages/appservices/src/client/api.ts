import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import type { GomtmSession } from "../session.js";

const instance = z.object({
	id: z.uuid(),
	name: z.string(),
	hostId: z.string(),
	createdAt: z.iso.datetime({ offset: true }),
});
const page = z.object({
	instances: z.array(instance),
	next: z.string().nullable(),
});
const hosts = z.object({
	hosts: z.array(z.object({ id: z.literal("cloudflare") })),
});
const status = z.object({
	status: z.enum(["ready", "stopped", "transitioning", "unavailable"]),
});
const fileLimit = 8 * 1024 * 1024;
const instances = "/api/appservices/instances";
const pathFor = (id: string) => `${instances}/${encodeURIComponent(id)}`;

export type Instance = z.infer<typeof instance>;
const errorBody = z.object({ code: z.string() });

class RequestError extends Error {
	constructor(
		readonly code?: string,
		readonly status?: number,
	) {
		super(code);
	}
}

export function isAccessError(error: unknown) {
	return (
		error instanceof RequestError &&
		(error.status === 401 || error.status === 403)
	);
}

export function codeOf(error: unknown) {
	return error instanceof RequestError ? error.code : undefined;
}

export function createRequests(session: GomtmSession, lifetime: AbortSignal) {
	const scope = AbortSignal.any([session.signal, lifetime]);
	async function request(path: string, init: RequestInit) {
		const signal = init.signal ? AbortSignal.any([scope, init.signal]) : scope;
		signal.throwIfAborted();
		const response = await session.fetch(path, { ...init, signal });
		signal.throwIfAborted();
		if (!response.ok) {
			const error = errorBody.safeParse(
				await response.json().catch(() => null),
			);
			signal.throwIfAborted();
			throw new RequestError(error.data?.code, response.status);
		}
		return { response, signal };
	}

	async function json<T>(
		path: string,
		schema: z.ZodType<T>,
		init: RequestInit,
	) {
		const { response, signal } = await request(path, init);
		const data = await response.json();
		signal.throwIfAborted();
		return schema.parse(data);
	}
	function query<T>(path: string, schema: z.ZodType<T>) {
		return queryOptions({
			queryKey: [path],
			queryFn: ({ signal }) => json(path, schema, { signal }),
		});
	}
	async function change(path: string, init: RequestInit, missing?: string) {
		try {
			const { response } = await request(path, init);
			if (response.status !== 204) throw new Error("Unexpected response");
		} catch (error) {
			if (
				missing &&
				error instanceof RequestError &&
				error.status === 404 &&
				error.code === missing
			)
				return;
			throw error;
		}
	}

	return {
		signal: scope,
		hosts: query("/api/appservices/hosts", hosts),
		list(cursor?: string) {
			return query(
				cursor ? `${instances}?${new URLSearchParams({ cursor })}` : instances,
				page,
			);
		},
		instance: (id: string) => query(pathFor(id), instance),
		status: (id: string) => query(`${pathFor(id)}/status`, status),
		create(input: { hostId: "cloudflare"; name: string }) {
			return json(instances, instance, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(input),
			});
		},
		lifecycle(id: string, action: "start" | "stop") {
			return change(`${pathFor(id)}/${action}`, { method: "POST" });
		},
		remove: (id: string) =>
			change(pathFor(id), { method: "DELETE" }, "not_found"),
		async file(
			id: string,
			path: string,
			method: "GET" | "PUT" | "DELETE",
			text: string,
		) {
			const url = `${pathFor(id)}/files?${new URLSearchParams({ path })}`;
			if (method === "DELETE") return change(url, { method }, "file_not_found");
			if (method === "PUT") {
				const body = new Blob([text], { type: "application/octet-stream" });
				if (body.size > fileLimit) throw new RequestError("file_too_large");
				return change(url, { method, body });
			}
			const { response, signal } = await request(url, { method });
			const bytes = await response.arrayBuffer();
			signal.throwIfAborted();
			if (bytes.byteLength > fileLimit)
				throw new RequestError("file_too_large");
			try {
				return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
			} catch {
				throw new RequestError("invalid_text_file");
			}
		},
	};
}

export type Requests = ReturnType<typeof createRequests>;
